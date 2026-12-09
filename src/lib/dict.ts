// Автоматическое заполнение слова из бесплатных источников:
//  • Free Dictionary API (dictionaryapi.dev) — транскрипция, аудио, часть речи, определения
//  • MyMemory — перевод на русский
//  • CEFR-J Wordlist v1.5 + Octanove C1/C2 — уровень CEFR (встроенный список)

export type Lookup = {
  word: string
  transcription_uk: string
  transcription_us: string
  audio_uk: string
  audio_us: string
  pos: string
  definition: string
  example: string
  level: string
  levelApprox: boolean
  meanings: { pos: string; defs: { definition: string; example?: string }[] }[]
  found: boolean
}

const mem = new Map<string, Promise<Lookup>>()
const LS_KEY = 'dict-cache-v1'

function lsGet(): Record<string, Lookup> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}')
  } catch {
    return {}
  }
}
function lsPut(key: string, v: Lookup) {
  try {
    const all = lsGet()
    all[key] = v
    const keys = Object.keys(all)
    if (keys.length > 800) for (const k of keys.slice(0, keys.length - 800)) delete all[k]
    localStorage.setItem(LS_KEY, JSON.stringify(all))
  } catch {
    /* переполнено — не страшно */
  }
}

let cefrPromise: Promise<Record<string, number>> | null = null
function cefr() {
  if (!cefrPromise) cefrPromise = import('../data/cefr.json').then((m) => (m.default || m) as Record<string, number>)
  return cefrPromise
}
const LV = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'x', 'y', 'sb', 'sth', 'somebody', 'something', 'someone', 'one', "one's", 'smb', 'smth'])

export async function cefrLevel(text: string): Promise<{ level: string; approx: boolean }> {
  const m = await cefr()
  const w = text.toLowerCase().trim()
  if (m[w] !== undefined) return { level: LV[m[w]], approx: false }
  const parts = w.split(/[^a-z'-]+/).filter((p) => p && !STOP.has(p))
  if (!parts.length) return { level: '', approx: false }
  let max = -1
  for (const p of parts) {
    const base = m[p] ?? m[p.replace(/(ing|ed|es|s)$/, '')] ?? m[p.replace(/(ing|ed)$/, 'e')]
    if (base === undefined) return { level: '', approx: true }
    max = Math.max(max, base)
  }
  return { level: max >= 0 ? LV[max] : '', approx: parts.length > 1 }
}

export function isEnglish(s: string) {
  return /[a-z]/i.test(s) && !/[а-яё]/i.test(s)
}

export function lookup(raw: string): Promise<Lookup> {
  const key = raw.trim().toLowerCase()
  if (!mem.has(key)) {
    const cached = lsGet()[key]
    if (cached) mem.set(key, Promise.resolve(cached))
    else mem.set(key, doLookup(key))
  }
  return mem.get(key)!
}

async function doLookup(key: string): Promise<Lookup> {
  const out: Lookup = {
    word: key,
    transcription_uk: '',
    transcription_us: '',
    audio_uk: '',
    audio_us: '',
    pos: '',
    definition: '',
    example: '',
    level: '',
    levelApprox: false,
    meanings: [],
    found: false,
  }
  const lv = cefrLevel(key).catch(() => ({ level: '', approx: false }))
  try {
    const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(key))
    if (res.ok) {
      const data: any = await res.json()
      out.found = true
      for (const entry of data) {
        for (const ph of entry.phonetics || []) {
          const a: string = ph.audio || ''
          if (a.includes('-uk') || a.includes('-au')) {
            if (!out.audio_uk) out.audio_uk = a
            if (!out.transcription_uk && ph.text) out.transcription_uk = ph.text
          } else if (a.includes('-us')) {
            if (!out.audio_us) out.audio_us = a
            if (!out.transcription_us && ph.text) out.transcription_us = ph.text
          }
        }
        if (!out.transcription_uk && !out.transcription_us) {
          const t = entry.phonetic || (entry.phonetics || []).find((p: any) => p.text)?.text
          if (t) out.transcription_uk = t
        }
        for (const m of entry.meanings || []) {
          out.meanings.push({ pos: m.partOfSpeech, defs: (m.definitions || []).slice(0, 4).map((d: any) => ({ definition: d.definition, example: d.example })) })
        }
      }
      if (!out.audio_uk && !out.audio_us) {
        const any = data.flatMap((e: any) => e.phonetics || []).find((p: any) => p.audio)
        if (any) out.audio_us = any.audio
      }
      const first = out.meanings[0]
      if (first) {
        out.pos = first.pos
        out.definition = first.defs[0]?.definition || ''
        out.example = out.meanings.flatMap((m) => m.defs).find((d) => d.example)?.example || ''
      }
    }
  } catch {
    /* нет сети — оставим пустым */
  }
  if (!out.pos && key.includes(' ')) out.pos = /^(to )?\w+ (up|down|out|off|on|in|over|away|back|through|for|with|into)\b/.test(key) ? 'phrasal verb' : 'phrase'
  const l = await lv
  out.level = l.level
  out.levelApprox = l.approx
  if (out.found || out.level) lsPut(key, out)
  return out
}

const trMem = new Map<string, Promise<string>>()
export function translate(text: string, from = 'en', to = 'ru'): Promise<string> {
  const k = `${from}|${to}|${text.toLowerCase().trim()}`
  if (!trMem.has(k)) {
    trMem.set(
      k,
      fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.trim())}&langpair=${from}|${to}`)
        .then((r) => r.json())
        .then((d: any) => {
          const t: string = d?.responseData?.translatedText || ''
          if (!t || /MYMEMORY WARNING|INVALID/i.test(t)) return ''
          return t.toLowerCase() === text.toLowerCase() ? '' : t
        })
        .catch(() => ''),
    )
  }
  return trMem.get(k)!
}

let currentAudio: HTMLAudioElement | null = null
export function speak(text: string, url?: string, accent: 'uk' | 'us' = 'uk') {
  if (currentAudio) currentAudio.pause()
  if (url) {
    currentAudio = new Audio(url)
    currentAudio.play().catch(() => tts(text, accent))
    return
  }
  tts(text, accent)
}
function tts(text: string, accent: 'uk' | 'us') {
  if (!('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = accent === 'uk' ? 'en-GB' : 'en-US'
  const v = speechSynthesis.getVoices().find((v) => v.lang === u.lang) || speechSynthesis.getVoices().find((v) => v.lang.startsWith('en'))
  if (v) u.voice = v
  u.rate = 0.9
  speechSynthesis.speak(u)
}

export function oxfordUrl(w: string) {
  return 'https://www.oxfordlearnersdictionaries.com/search/english/?q=' + encodeURIComponent(w.trim())
}
export function cambridgeUrl(w: string) {
  return 'https://dictionary.cambridge.org/dictionary/english-russian/' + encodeURIComponent(w.trim().toLowerCase().replace(/\s+/g, '-'))
}
