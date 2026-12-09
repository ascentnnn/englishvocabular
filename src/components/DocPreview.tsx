import { useEffect, useState } from 'react'
import { unzipSync, strFromU8 } from 'fflate'

// Предпросмотр документов прямо на сайте: Word (.docx, .doc), Excel (.xlsx, .csv), RTF.
// Всё читается в браузере, файл никуда не отправляется.

type Out = { kind: 'html'; html: string } | { kind: 'table'; rows: string[][] } | { kind: 'text'; text: string } | { kind: 'none' }

/** Оставляем только безопасную разметку: без скриптов, стилей и обработчиков. */
function clean(html: string) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const allowed = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'STRONG', 'B', 'EM', 'I', 'U', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'BR', 'A', 'SUP', 'SUB', 'BLOCKQUOTE', 'DIV', 'SPAN', 'IMG'])
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!allowed.has(child.tagName)) {
        child.replaceWith(...Array.from(child.childNodes))
        continue
      }
      for (const a of Array.from(child.attributes)) {
        const keep = (child.tagName === 'A' && a.name === 'href' && /^https?:/i.test(a.value)) || (child.tagName === 'IMG' && a.name === 'src' && /^data:image\//i.test(a.value)) || ((child.tagName === 'TD' || child.tagName === 'TH') && /^(colspan|rowspan)$/.test(a.name))
        if (!keep) child.removeAttribute(a.name)
      }
      if (child.tagName === 'A') (child.setAttribute('target', '_blank'), child.setAttribute('rel', 'noopener noreferrer'))
      walk(child)
    }
  }
  walk(doc.body.firstElementChild!)
  return doc.body.firstElementChild!.innerHTML
}

/** Минимальное чтение контейнера OLE (CFB), в котором лежит старый .doc */
function cfbStreams(u8: Uint8Array): Record<string, Uint8Array> {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const sh = dv.getUint16(0x1e, true)
  const ss = 1 << sh
  const miniSs = 1 << dv.getUint16(0x20, true)
  const nFat = dv.getUint32(0x2c, true)
  const dirStart = dv.getUint32(0x30, true)
  const cutoff = dv.getUint32(0x38, true)
  const miniFatStart = dv.getUint32(0x3c, true)
  let difatSec = dv.getUint32(0x44, true)
  const off = (n: number) => (n + 1) * ss
  const fatSecs: number[] = []
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(0x4c + i * 4, true))
  while (difatSec < 0xfffffffa && fatSecs.length < nFat) {
    for (let i = 0; i < ss / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(off(difatSec) + i * 4, true))
    difatSec = dv.getUint32(off(difatSec) + ss - 4, true)
  }
  const fat: number[] = []
  for (const fs of fatSecs) for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(off(fs) + i * 4, true))
  const chain = (start: number, table: number[]) => {
    const out: number[] = []
    for (let n = start; n < 0xfffffffa && out.length < 1_000_000; n = table[n]) out.push(n)
    return out
  }
  const read = (start: number, size: number) => {
    const out = new Uint8Array(size)
    let pos = 0
    for (const n of chain(start, fat)) {
      const len = Math.min(ss, size - pos)
      if (len <= 0) break
      out.set(u8.subarray(off(n), off(n) + len), pos)
      pos += len
    }
    return out
  }
  const dirBytes = read(dirStart, chain(dirStart, fat).length * ss)
  const ddv = new DataView(dirBytes.buffer)
  type E = { name: string; type: number; start: number; size: number }
  const entries: E[] = []
  for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
    const nl = ddv.getUint16(o + 0x40, true)
    let name = ''
    for (let i = 0; i < nl / 2 - 1; i++) name += String.fromCharCode(ddv.getUint16(o + i * 2, true))
    entries.push({ name, type: dirBytes[o + 0x42], start: ddv.getUint32(o + 0x74, true), size: ddv.getUint32(o + 0x78, true) })
  }
  const root = entries.find((e) => e.type === 5)!
  const mini = root ? read(root.start, root.size) : new Uint8Array()
  const miniFat: number[] = []
  if (miniFatStart < 0xfffffffa) {
    const mf = read(miniFatStart, chain(miniFatStart, fat).length * ss)
    const mdv = new DataView(mf.buffer)
    for (let i = 0; i < mf.length / 4; i++) miniFat.push(mdv.getUint32(i * 4, true))
  }
  const readMini = (start: number, size: number) => {
    const out = new Uint8Array(size)
    let pos = 0
    for (const n of chain(start, miniFat)) {
      const len = Math.min(miniSs, size - pos)
      if (len <= 0) break
      out.set(mini.subarray(n * miniSs, n * miniSs + len), pos)
      pos += len
    }
    return out
  }
  const out: Record<string, Uint8Array> = {}
  for (const e of entries) if (e.type === 2) out[e.name] = e.size < cutoff ? readMini(e.start, e.size) : read(e.start, e.size)
  return out
}

const CP1252: Record<number, number> = { 0x80: 0x20ac, 0x82: 0x201a, 0x84: 0x201e, 0x85: 0x2026, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x96: 0x2013, 0x97: 0x2014 }

/** Текст старого .doc (Word 97–2003) по таблице кусков (piece table) */
function docText(buf: ArrayBuffer): string {
  const st = cfbStreams(new Uint8Array(buf))
  const wd = st['WordDocument']
  if (!wd) return ''
  const w = new DataView(wd.buffer, wd.byteOffset, wd.byteLength)
  const flags = w.getUint16(0x0a, true)
  const table = st[flags & 0x0200 ? '1Table' : '0Table']
  const ccpText = w.getInt32(0x4c, true)
  const fcClx = w.getUint32(0x1a2, true)
  const lcbClx = w.getUint32(0x1a6, true)
  let text = ''
  if (table && lcbClx) {
    const t = new DataView(table.buffer, table.byteOffset, table.byteLength)
    let p = fcClx
    while (table[p] === 1) p += 3 + t.getUint16(p + 1, true)
    if (table[p] === 2) {
      const lcb = t.getUint32(p + 1, true)
      const base = p + 5
      const n = (lcb - 4) / 12
      for (let i = 0; i < n && text.length < ccpText; i++) {
        const cp0 = t.getUint32(base + i * 4, true)
        const cp1 = t.getUint32(base + (i + 1) * 4, true)
        const fcRaw = t.getUint32(base + (n + 1) * 4 + i * 8 + 2, true)
        const compressed = (fcRaw & 0x40000000) !== 0
        const fc = fcRaw & 0x3fffffff
        const count = cp1 - cp0
        if (compressed) {
          const o = fc / 2
          for (let k = 0; k < count && o + k < wd.length; k++) {
            const b = wd[o + k]
            text += String.fromCharCode(CP1252[b] || b)
          }
        } else {
          for (let k = 0; k < count && fc + k * 2 + 1 < wd.length; k++) text += String.fromCharCode(w.getUint16(fc + k * 2, true))
        }
      }
    }
  }
  if (!text) {
    const fcMin = w.getUint32(0x18, true)
    for (let k = 0; k < ccpText && fcMin + k < wd.length; k++) text += String.fromCharCode(wd[fcMin + k])
  }
  return text
    .slice(0, ccpText)
    .replace(/\x13[^\x14\x15]*\x14?|\x15/g, '')
    .replace(/[\x07]/g, '\t')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/\r/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function xlsxRows(buf: ArrayBuffer): string[][] {
  const z = unzipSync(new Uint8Array(buf))
  const xml = (p: string) => (z[p] ? new DOMParser().parseFromString(strFromU8(z[p]), 'application/xml') : null)
  const shared = Array.from(xml('xl/sharedStrings.xml')?.getElementsByTagName('si') || []).map((si) => Array.from(si.getElementsByTagName('t')).map((t) => t.textContent || '').join(''))
  const sheet = xml('xl/worksheets/sheet1.xml')
  if (!sheet) return []
  const col = (ref: string) => ref.replace(/\d+/g, '').split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1
  const rows: string[][] = []
  for (const row of Array.from(sheet.getElementsByTagName('row')).slice(0, 500)) {
    const r: string[] = []
    for (const c of Array.from(row.getElementsByTagName('c'))) {
      const v = c.getElementsByTagName('v')[0]?.textContent ?? c.getElementsByTagName('t')[0]?.textContent ?? ''
      r[col(c.getAttribute('r') || 'A')] = c.getAttribute('t') === 's' ? shared[Number(v)] ?? '' : v
    }
    rows.push(Array.from(r, (x) => x ?? ''))
  }
  return rows
}

function csvRows(text: string): string[][] {
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ','
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(0, 500)
    .map((l) => l.split(sep).map((x) => x.replace(/^"|"$/g, '')))
}

function rtfText(s: string) {
  return s
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(Number(n) < 0 ? Number(n) + 65536 : Number(n)))
    .replace(/\\par[d]?/g, '\n')
    .replace(/\{\\\*[^{}]*\}|\\[a-z]+-?\d* ?|[{}]/gi, '')
    .trim()
}

export function canPreviewDoc(name: string) {
  return /\.(docx|doc|xlsx|csv|rtf)$/i.test(name)
}

export function DocPreview({ src, name }: { src: string; name: string }) {
  const [out, setOut] = useState<Out | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const buf = await fetch(src, { credentials: 'same-origin' }).then((r) => {
          if (!r.ok) throw new Error('Файл не скачался')
          return r.arrayBuffer()
        })
        const ext = (name.split('.').pop() || '').toLowerCase()
        let o: Out = { kind: 'none' }
        if (ext === 'docx') {
          const mammoth: any = await import('mammoth')
          const r = await (mammoth.default || mammoth).convertToHtml({ arrayBuffer: buf })
          o = { kind: 'html', html: clean(r.value) }
        } else if (ext === 'doc') {
          const t = docText(buf)
          o = t ? { kind: 'text', text: t } : { kind: 'none' }
        } else if (ext === 'xlsx') o = { kind: 'table', rows: xlsxRows(buf) }
        else if (ext === 'csv') o = { kind: 'table', rows: csvRows(new TextDecoder().decode(buf)) }
        else if (ext === 'rtf') o = { kind: 'text', text: rtfText(new TextDecoder('windows-1251').decode(buf)) }
        if (alive) setOut(o)
      } catch (e: any) {
        if (alive) setErr(e?.message || 'Не удалось открыть файл')
      }
    })()
    return () => {
      alive = false
    }
  }, [src, name])

  if (err) return <div className="doc-sheet muted">Не получилось показать файл: {err}. Скачайте его кнопкой «Скачать».</div>
  if (!out) return <div className="doc-sheet muted">Открываю документ…</div>
  if (out.kind === 'none') return <div className="doc-sheet muted">В этом файле не нашлось текста для показа. Скачайте его кнопкой «Скачать».</div>
  if (out.kind === 'html') return <div className="doc-sheet" dangerouslySetInnerHTML={{ __html: out.html }} />
  if (out.kind === 'text')
    return (
      <div className="doc-sheet">
        {name.toLowerCase().endsWith('.doc') && <p className="doc-note">Старый формат Word: показываю только текст, без оформления.</p>}
        {out.text.split(/\n{2,}|\n/).map((p, i) => (p.trim() ? <p key={i}>{p}</p> : null))}
      </div>
    )
  return (
    <div className="doc-sheet table">
      <table>
        <tbody>
          {out.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
