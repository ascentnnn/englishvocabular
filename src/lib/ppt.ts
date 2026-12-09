// Извлечение текста слайдов из .ppt (PowerPoint 97–2003) и .pptx прямо в браузере.
import * as CFB from 'cfb'
import { unzipSync, strFromU8 } from 'fflate'

export async function extractSlides(file: File | { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<string[]> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const name = file.name.toLowerCase()
  if (name.endsWith('.pptx') || name.endsWith('.ppsx') || (buf[0] === 0x50 && buf[1] === 0x4b)) return extractPptx(buf)
  return extractPpt(buf)
}

// ---------- PPTX ----------
function extractPptx(buf: Uint8Array): string[] {
  const files = unzipSync(buf, { filter: (f) => f.name.startsWith('ppt/') && (f.name.endsWith('.xml') || f.name.endsWith('.rels')) })
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : '')
  const pres = read('ppt/presentation.xml')
  const rels = read('ppt/_rels/presentation.xml.rels')
  const relMap = new Map<string, string>()
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1]
    const target = /Target="([^"]+)"/.exec(m[0])?.[1]
    if (id && target) relMap.set(id, target)
  }
  const order: string[] = []
  for (const m of pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
    const t = relMap.get(m[1])
    if (t) order.push('ppt/' + t.replace(/^\/?ppt\//, '').replace(/^\.\.\//, ''))
  }
  if (!order.length) {
    order.push(
      ...Object.keys(files)
        .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
        .sort((a, b) => Number(/(\d+)\.xml/.exec(a)![1]) - Number(/(\d+)\.xml/.exec(b)![1])),
    )
  }
  return order.map((p) => {
    const xml = read(p)
    const paras: string[] = []
    for (const pm of xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p [^>]*>([\s\S]*?)<\/a:p>/g)) {
      const inner = pm[1] ?? pm[2] ?? ''
      const text = Array.from(inner.matchAll(/<a:t>([\s\S]*?)<\/a:t>|<a:br\/>/g))
        .map((t) => (t[0] === '<a:br/>' ? '\n' : decodeXml(t[1])))
        .join('')
      if (text.trim()) paras.push(text.trim())
    }
    return paras.join('\n')
  })
}

function decodeXml(s: string) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
}

// ---------- PPT (бинарный) ----------
type Rec = { type: number; inst: number; ver: number; len: number; start: number; body: number }

function readRec(d: DataView, off: number): Rec | null {
  if (off + 8 > d.byteLength) return null
  const vi = d.getUint16(off, true)
  return { ver: vi & 0xf, inst: vi >> 4, type: d.getUint16(off + 2, true), len: d.getUint32(off + 4, true), start: off, body: off + 8 }
}

function children(d: DataView, r: Rec): Rec[] {
  const out: Rec[] = []
  let off = r.body
  const end = Math.min(r.body + r.len, d.byteLength)
  while (off + 8 <= end) {
    const c = readRec(d, off)
    if (!c || c.body + c.len > end + 8) break
    out.push(c)
    off = c.body + c.len
  }
  return out
}

function textOf(d: DataView, u8: Uint8Array, r: Rec): string {
  if (r.type === 0x0fa0) {
    let s = ''
    for (let i = 0; i + 1 < r.len; i += 2) s += String.fromCharCode(d.getUint16(r.body + i, true))
    return s
  }
  if (r.type === 0x0fa8) {
    let s = ''
    for (let i = 0; i < r.len; i++) s += String.fromCharCode(u8[r.body + i])
    return s
  }
  return ''
}

function collectText(d: DataView, u8: Uint8Array, r: Rec, out: string[], depth = 0) {
  if (depth > 30) return
  if (r.type === 0x0fa0 || r.type === 0x0fa8) {
    const t = textOf(d, u8, r)
    if (t.trim() && t !== '*') out.push(t)
    return
  }
  if (r.ver === 0xf) for (const c of children(d, r)) collectText(d, u8, c, out, depth + 1)
}

const clean = (s: string) =>
  s
    .replace(/[\r\x0b]/g, '\n')
    .replace(/[\x00-\x08\x0c\x0e-\x1f]/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim()

function extractPpt(buf: Uint8Array): string[] {
  const cfb = CFB.read(buf, { type: 'array' })
  const docEntry = CFB.find(cfb, 'PowerPoint Document')
  if (!docEntry || !docEntry.content) throw new Error('Это не похоже на файл PowerPoint')
  const u8 = docEntry.content instanceof Uint8Array ? docEntry.content : new Uint8Array(docEntry.content as ArrayLike<number>)
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)

  // 1) persist directory через цепочку UserEditAtom
  const persist = new Map<number, number>()
  let docRef = 0
  const cu = CFB.find(cfb, 'Current User')
  let editOff = -1
  if (cu && cu.content && cu.content.length >= 20) {
    const cuu = cu.content instanceof Uint8Array ? cu.content : new Uint8Array(cu.content as ArrayLike<number>)
    editOff = new DataView(cuu.buffer, cuu.byteOffset, cuu.byteLength).getUint32(16, true)
  }
  const seen = new Set<number>()
  while (editOff > 0 && editOff < u8.length && !seen.has(editOff)) {
    seen.add(editOff)
    const ue = readRec(d, editOff)
    if (!ue || ue.type !== 0x0ff5) break
    const lastEdit = d.getUint32(ue.body + 8, true)
    const pdOff = d.getUint32(ue.body + 12, true)
    if (!docRef) docRef = d.getUint32(ue.body + 16, true)
    const pd = readRec(d, pdOff)
    if (pd && pd.type === 0x1772) {
      let p = pd.body
      const end = pd.body + pd.len
      while (p + 4 <= end) {
        const v = d.getUint32(p, true)
        const id = v & 0xfffff
        const cnt = v >>> 20
        p += 4
        for (let i = 0; i < cnt && p + 4 <= end; i++, p += 4) if (!persist.has(id + i)) persist.set(id + i, d.getUint32(p, true))
      }
    }
    editOff = lastEdit
  }

  // 2) документ → SlideListWithText (instance 0)
  let docRec: Rec | null = docRef && persist.has(docRef) ? readRec(d, persist.get(docRef)!) : null
  if (!docRec || docRec.type !== 0x03e8) {
    // запасной путь: ищем Document последовательно
    docRec = null
    let off = 0
    while (off + 8 <= u8.length) {
      const r = readRec(d, off)
      if (!r) break
      if (r.type === 0x03e8) docRec = r
      off = r.body + r.len
    }
  }
  if (!docRec) throw new Error('Не удалось прочитать структуру презентации')

  const slides: { ref: number; listText: string[] }[] = []
  for (const c of children(d, docRec)) {
    if (c.type === 0x0ff0 && c.inst === 0) {
      let cur: { ref: number; listText: string[] } | null = null
      for (const a of children(d, c)) {
        if (a.type === 0x03f3) {
          cur = { ref: d.getUint32(a.body, true), listText: [] }
          slides.push(cur)
        } else if (cur && (a.type === 0x0fa0 || a.type === 0x0fa8)) {
          const t = textOf(d, u8, a)
          if (t.trim()) cur.listText.push(t)
        }
      }
    }
  }

  // 3) текст из каждого слайда (OfficeArt client textbox)
  return slides.map((s) => {
    const off = persist.get(s.ref)
    const own: string[] = []
    if (off !== undefined) {
      const r = readRec(d, off)
      if (r && r.type === 0x03ee) collectText(d, u8, r, own)
    }
    const parts = own.length ? own : s.listText
    // убираем дубли (иногда текст есть и там, и там)
    const uniq: string[] = []
    for (const p of parts.map(clean)) if (p && !uniq.includes(p)) uniq.push(p)
    return uniq.join('\n')
  })
}

// ---------- пары «вопрос → ответ» ----------
export const hasCyr = (s: string) => /[а-яё]/i.test(s)

/**
 * Пары слайдов. offset=2 — «через один» (как в AM 1 Vocabulary: 1↔3, 2↔4, 5↔7, 6↔8…),
 * offset=1 — подряд (1↔2, 3↔4…).
 * Возвращает пары [индекс русского слайда, индекс английского слайда], если язык определён,
 * иначе [первый, второй].
 */
export function makePairs(slides: string[], offset: number): { front: number; back: number }[] {
  const out: { front: number; back: number }[] = []
  const block = offset * 2
  for (let b = 0; b < slides.length; b += block) {
    // неполный последний блок: оставшиеся слайды идут парами подряд
    if (b + block > slides.length) {
      for (let a = b; a < slides.length; a += 2) {
        const c = a + 1 < slides.length ? a + 1 : -1
        if (c >= 0 && !hasCyr(slides[a]) && hasCyr(slides[c])) out.push({ front: c, back: a })
        else out.push({ front: a, back: c })
      }
      break
    }
    for (let k = 0; k < offset; k++) {
      const a = b + k
      const c = b + k + offset
      if (c >= slides.length) {
        if (a < slides.length) out.push({ front: a, back: -1 })
        continue
      }
      // русский слайд — вопрос, английский — ответ
      if (!hasCyr(slides[a]) && hasCyr(slides[c])) out.push({ front: c, back: a })
      else out.push({ front: a, back: c })
    }
  }
  return out.sort((x, y) => Math.min(x.front, x.back < 0 ? x.front : x.back) - Math.min(y.front, y.back < 0 ? y.front : y.back))
}
