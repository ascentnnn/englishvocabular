// Немецкий: данные слова берём из немецкого Викисловаря (de.wiktionary.org) прямо из браузера.
// Оттуда: род (der/die/das), множественное число, формы глагола, произношение IPA, запись голоса,
// часть речи и толкование по-немецки. Перевод на русский делает dict.ts (Google, запасной MyMemory).

export type DeInfo = {
  word: string // как в словаре, с правильной заглавной буквой
  gender: '' | 'm' | 'f' | 'n' | 'pl'
  plural: string // «die Hunde» или формы глагола «ging, ist gegangen»
  ipa: string
  audio: string
  pos: string
  definition: string
  example: string
  meanings: { pos: string; defs: { definition: string; example?: string }[] }[]
  found: boolean
}

export const ARTICLE: Record<string, string> = { m: 'der', f: 'die', n: 'das', pl: 'die' }
const ART_GENDER: Record<string, 'm' | 'f' | 'n'> = { der: 'm', die: 'f', das: 'n' }

const POS_RU: Record<string, string> = {
  Substantiv: 'noun',
  Verb: 'verb',
  Adjektiv: 'adjective',
  Adverb: 'adverb',
  Präposition: 'preposition',
  Konjunktion: 'conjunction',
  Pronomen: 'pronoun',
  Personalpronomen: 'pronoun',
  Interjektion: 'interjection',
  Numerale: 'numeral',
  Kardinalzahl: 'numeral',
  Redewendung: 'phrase',
  Partikel: 'particle',
}

/** «der Hund» → { word: 'Hund', gender: 'm' } */
export function splitArticle(raw: string): { word: string; gender: '' | 'm' | 'f' | 'n' } {
  const m = raw.trim().match(/^(der|die|das)\s+(.+)$/i)
  if (!m) return { word: raw.trim(), gender: '' }
  return { word: m[2].trim(), gender: ART_GENDER[m[1].toLowerCase()] }
}

/** Убирает вики-разметку: [[a|b]] → b, {{…}} → '', ''курсив'' → курсив */
export function clean(s: string): string {
  let t = s
  for (let i = 0; i < 3; i++) t = t.replace(/\{\{(?:K|Ü|Ref|ref)[^{}]*\}\}/g, '').replace(/\{\{[^{}]*\}\}/g, (m) => {
    // {{ugs.}} → ugs., {{trans.|…}} → «trans.» — короткие пометки оставляем как текст
    const inner = m.slice(2, -2).split('|')[0]
    return /^[a-zäöüß]{2,10}\.$/i.test(inner) ? inner : ''
  })
  t = t.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/<[^>]+>/g, '')
  t = t.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '')
  return t.replace(/\s+/g, ' ').replace(/^[\s,;:]+/, '').trim()
}

function field(block: string, name: string): string {
  const re = new RegExp('\\|\\s*' + name.replace(/ /g, '\\s*') + '\\s*=\\s*([^|\\n}]*)')
  const m = block.match(re)
  return m ? m[1].trim() : ''
}

function numbered(section: string, head: string): string[] {
  const i = section.indexOf('{{' + head + '}}')
  if (i < 0) return []
  const rest = section.slice(i + head.length + 4)
  const end = rest.search(/\n\{\{[A-ZÄÖÜ][^}|]*\}\}|\n==/)
  return (end >= 0 ? rest.slice(0, end) : rest)
    .split('\n')
    .filter((l) => /^:\s*\[\d/.test(l))
    .map((l) => clean(l.replace(/^:\s*\[[^\]]*\]\s*/, '')))
    .filter(Boolean)
}

/** Разбор вики-текста одной статьи (только раздел «Deutsch»). Отдельно — чтобы можно было проверить без сети. */
export function parseWikitext(title: string, wt: string): DeInfo {
  const out: DeInfo = { word: title, gender: '', plural: '', ipa: '', audio: '', pos: '', definition: '', example: '', meanings: [], found: false }
  const parts = wt.split(/\n(?=== )/)
  const de = parts.find((p) => /\{\{Sprache\|Deutsch\}\}/.test(p.split('\n')[0]))
  if (!de) return out
  out.found = true
  // Каждая часть речи начинается с === {{Wortart|…|Deutsch}} … ===
  const sections = de.split(/\n(?====\s)/).filter((s) => /\{\{Wortart\|/.test(s.split('\n')[0]))
  sections.forEach((sec, idx) => {
    const head = sec.split('\n')[0]
    const pos = head.match(/\{\{Wortart\|([^|}]+)/)?.[1] || ''
    const defs = numbered(sec, 'Bedeutungen')
    const ex = numbered(sec, 'Beispiele')
    out.meanings.push({ pos: POS_RU[pos] || pos, defs: defs.slice(0, 4).map((d, i) => ({ definition: d, example: ex[i] })) })
    if (idx > 0) return
    out.pos = POS_RU[pos] || pos
    const g = head.match(/\{\{(m|f|n)\}\}/)
    if (g) out.gender = g[1] as 'm' | 'f' | 'n'
    else if (/\{\{Wortart\|Substantiv/.test(head) && /\{\{Pl\.\}\}|Pluraletantum/.test(head)) out.gender = 'pl'
    const tbl = sec.match(/\{\{Deutsch (Substantiv|Verb|Adjektiv) Übersicht[\s\S]*?\n\}\}/)?.[0] || ''
    if (pos === 'Substantiv') {
      if (!out.gender) {
        const gg = field(tbl, 'Genus') || field(tbl, 'Genus 1')
        if (/^[mfn]$/.test(gg)) out.gender = gg as 'm' | 'f' | 'n'
      }
      const pl = field(tbl, 'Nominativ Plural') || field(tbl, 'Nominativ Plural 1')
      if (pl && pl !== '—' && pl !== '-') out.plural = 'die ' + pl
    } else if (pos === 'Verb') {
      const prt = field(tbl, 'Präteritum_ich')
      const p2 = field(tbl, 'Partizip II')
      const hv = field(tbl, 'Hilfsverb') || 'haben'
      const aux = hv === 'sein' ? 'ist' : 'hat'
      if (prt || p2) out.plural = [prt, p2 && `${aux} ${p2}`].filter(Boolean).join(', ')
    } else if (pos === 'Adjektiv') {
      const k = field(tbl, 'Komparativ')
      const s = field(tbl, 'Superlativ')
      if (k || s) out.plural = [k, s && `am ${s}`].filter(Boolean).join(', ')
    }
    out.ipa = sec.match(/\{\{Lautschrift\|([^}|]+)\}\}/)?.[1] || ''
    const au = sec.match(/\{\{Audio\|([^}|]+\.(?:ogg|mp3|wav|oga|flac))/i)?.[1]
    if (au) out.audio = 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(au.trim().replace(/ /g, '_'))
    out.definition = defs[0] || ''
    out.example = ex[0] || ''
  })
  if (out.ipa) out.ipa = '[' + out.ipa + ']'
  return out
}

async function fetchWikitext(title: string): Promise<{ title: string; wt: string } | null> {
  const url = `https://de.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext&format=json&formatversion=2&redirects=1&origin=*`
  const r = await fetch(url)
  if (!r.ok) return null
  const d: any = await r.json()
  if (!d?.parse?.wikitext) return null
  return { title: d.parse.title, wt: d.parse.wikitext }
}

/** Ищем слово как написано, затем с заглавной (существительные) и строчной буквы. */
export async function lookupDe(raw: string): Promise<DeInfo> {
  const { word, gender } = splitArticle(raw)
  const cap = word.charAt(0).toUpperCase() + word.slice(1)
  const tries = Array.from(new Set(gender ? [cap, word] : [word, cap, word.toLowerCase()]))
  for (const t of tries) {
    try {
      const page = await fetchWikitext(t)
      if (!page) continue
      const info = parseWikitext(page.title, page.wt)
      if (info.found) {
        if (gender && !info.gender) info.gender = gender
        return info
      }
    } catch {
      /* нет сети */
    }
  }
  return { word: gender ? cap : word, gender, plural: '', ipa: '', audio: '', pos: /\s/.test(word) ? 'phrase' : '', definition: '', example: '', meanings: [], found: false }
}

export function dudenUrl(w: string) {
  return 'https://www.duden.de/suchen/dudenonline/' + encodeURIComponent(splitArticle(w).word)
}
export function dwdsUrl(w: string) {
  return 'https://www.dwds.de/wb/' + encodeURIComponent(splitArticle(w).word)
}
export function ponsUrl(w: string) {
  return 'https://de.pons.com/%C3%BCbersetzung/deutsch-russisch/' + encodeURIComponent(splitArticle(w).word)
}
export function leoUrl(w: string) {
  return 'https://dict.leo.org/russisch-deutsch/' + encodeURIComponent(splitArticle(w).word)
}
