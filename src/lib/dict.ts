import { defaultVoice } from './prefs'
import { getLang } from './lang'
import { lookupDe, dudenUrl, dwdsUrl, ponsUrl, leoUrl, splitArticle } from './dict-de'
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
  /** немецкий: род, мн. число или формы глагола, слово с правильной заглавной буквой */
  gender?: '' | 'm' | 'f' | 'n' | 'pl'
  plural?: string
  canonical?: string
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
  if (getLang() === 'de') return lookupGerman(raw)
  const key = raw.trim().toLowerCase()
  if (!mem.has(key)) {
    const cached = lsGet()[key]
    if (cached) mem.set(key, Promise.resolve(cached))
    else mem.set(key, doLookup(key))
  }
  return mem.get(key)!
}

function lookupGerman(raw: string): Promise<Lookup> {
  const key = 'de:' + raw.trim().toLowerCase()
  if (!mem.has(key)) {
    const cached = lsGet()[key]
    if (cached) mem.set(key, Promise.resolve(cached))
    else
      mem.set(
        key,
        lookupDe(raw).then((d) => {
          const out: Lookup = {
            word: raw.trim().toLowerCase(),
            canonical: d.word,
            transcription_uk: d.ipa,
            transcription_us: '',
            audio_uk: d.audio,
            audio_us: '',
            pos: d.pos,
            definition: d.definition,
            example: d.example,
            level: '',
            levelApprox: false,
            meanings: d.meanings,
            found: d.found,
            gender: d.gender,
            plural: d.plural,
          }
          if (d.found) lsPut(key, out)
          return out
        }),
      )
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
  // Фраза, которой нет в словаре: собираем транскрипцию из отдельных слов
  if (!out.transcription_uk && !out.transcription_us && /\s/.test(key)) {
    const parts = key.split(/\s+/).filter((p) => /^[a-z'-]+$/.test(p)).slice(0, 6)
    if (parts.length > 1) {
      const subs = await Promise.all(parts.map((p) => (STOP.has(p) && !['a', 'the', 'to', 'of', 'an', 'one'].includes(p) ? Promise.resolve(null) : lookup(p).catch(() => null))))
      const strip = (t: string) => t.replace(/^[\/\[]|[\/\]]$/g, '')
      const uk = subs.map((l, i) => (l && (l.transcription_uk || l.transcription_us) ? strip(l.transcription_uk || l.transcription_us) : parts[i]))
      if (subs.some((l) => l && (l.transcription_uk || l.transcription_us))) {
        out.transcription_uk = '/' + uk.join(' ') + '/'
        out.found = true
      }
    }
  }
  if (!out.pos && key.includes(' ')) out.pos = /^(to )?\w+ (up|down|out|off|on|in|over|away|back|through|for|with|into)\b/.test(key) ? 'phrasal verb' : 'phrase'
  const l = await lv
  out.level = l.level
  out.levelApprox = l.approx
  if (out.found || out.level) lsPut(key, out)
  return out
}

// Перевод: сначала словарь Google (несколько значений по частям речи — точнее для
// отдельных слов и фраз), если недоступен — MyMemory.
const trMem = new Map<string, Promise<string>>()
const TR_KEY = 'tr-cache-v2'
function trCacheGet(k: string): string | undefined {
  try { return JSON.parse(localStorage.getItem(TR_KEY) || '{}')[k] } catch { return undefined }
}
function trCachePut(k: string, v: string) {
  try {
    const all = JSON.parse(localStorage.getItem(TR_KEY) || '{}')
    all[k] = v
    const keys = Object.keys(all)
    if (keys.length > 1500) for (const x of keys.slice(0, keys.length - 1500)) delete all[x]
    localStorage.setItem(TR_KEY, JSON.stringify(all))
  } catch { /* не страшно */ }
}

async function googleTranslate(text: string, from: string, to: string): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${from}&tl=${to}&dt=t&dt=bd&q=${encodeURIComponent(text)}`
  const r = await fetch(url)
  if (!r.ok) throw new Error('google ' + r.status)
  const d: any = await r.json()
  const main: string = (d?.[0] || []).map((x: any) => x?.[0] || '').join('').trim()
  const dict: any[] = Array.isArray(d?.[1]) ? d[1] : []
  const isShort = text.trim().split(/\s+/).length <= 3
  if (isShort && dict.length) {
    // Берём самые частые значения: до 3 из первой части речи и по 1 из остальных
    const out: string[] = []
    dict.forEach((grp: any, i: number) => {
      const words: string[] = (grp?.[1] || []).slice(0, i === 0 ? 3 : 1)
      for (const w of words) if (w && !out.includes(w)) out.push(w)
    })
    if (main && !out.includes(main.toLowerCase()) && !out.includes(main)) out.unshift(main)
    return out.slice(0, 4).join(', ')
  }
  return main
}

async function myMemory(text: string, from: string, to: string): Promise<string> {
  const d: any = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|${to}`).then((r) => r.json())
  const t: string = d?.responseData?.translatedText || ''
  if (!t || /MYMEMORY WARNING|INVALID/i.test(t)) return ''
  return t
}

export function translate(text: string, from: string = getLang(), to = 'ru'): Promise<string> {
  const q = text.trim()
  const k = `${from}|${to}|${q.toLowerCase()}`
  if (!trMem.has(k)) {
    const cached = trCacheGet(k)
    if (cached) trMem.set(k, Promise.resolve(cached))
    else
      trMem.set(
        k,
        (async () => {
          let t = ''
          try { t = await googleTranslate(q, from, to) } catch { /* попробуем запасной */ }
          if (!t) { try { t = await myMemory(q, from, to) } catch { t = '' } }
          if (t.toLowerCase() === q.toLowerCase()) t = ''
          if (t) trCachePut(k, t)
          else trMem.delete(k)
          return t
        })(),
      )
  }
  return trMem.get(k)!
}

// ---------- Звук ----------
// Одна точка воспроизведения: новый звук всегда останавливает предыдущий
// (и запись, и синтез речи), повторные клики не накладываются друг на друга.
let currentAudio: HTMLAudioElement | null = null
let playToken = 0
let voices: SpeechSynthesisVoice[] = []
function loadVoices() {
  if (!('speechSynthesis' in window)) return
  voices = speechSynthesis.getVoices()
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  loadVoices()
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices)
}

function stopAll() {
  if (currentAudio) {
    currentAudio.onerror = null
    currentAudio.pause()
    currentAudio.src = ''
    currentAudio = null
  }
  if ('speechSynthesis' in window) speechSynthesis.cancel()
}

function playUrl(url: string, onFail: () => void, token: number, onEnd?: () => void) {
  const a = new Audio(url)
  if (onEnd) a.onended = () => token === playToken && onEnd()
  currentAudio = a
  let failed = false
  const fail = () => {
    if (failed || token !== playToken) return
    failed = true
    onFail()
  }
  a.onerror = fail
  a.play().catch((e) => { if (e?.name !== 'AbortError') fail() })
}

const canOgg = typeof Audio !== 'undefined' && !!new Audio().canPlayType?.('audio/ogg; codecs="vorbis"')

export function speak(text: string, url?: string, accentArg?: 'uk' | 'us' | 'de') {
  const t = (text || '').trim()
  if (!t) return
  if (accentArg === 'de' || (!accentArg && getLang() === 'de')) return speakDe(t, url)
  const accent = (accentArg as 'uk' | 'us') || defaultVoice()
  stopAll()
  const token = ++playToken
  // Порядок: живая запись из словаря в нужном варианте → естественный голос Google
  // в нужном варианте → системный голос браузера (только если сети нет).
  const browser = () => tts(t, accent)
  const natural = () => playChunks(chunks(t), accent, browser, token)
  if (url && urlAccent(url) !== (accent === 'uk' ? 'us' : 'uk')) return playUrl(url, natural, token)
  if (isEnglish(t) && !/\s/.test(t)) {
    const cached = lsGet()[t.toLowerCase()]
    const u = cached && (accent === 'us' ? cached.audio_us : cached.audio_uk)
    if (u) return playUrl(u, natural, token)
  }
  natural()
}

/** Немецкий: запись носителя из Викисловаря (если браузер умеет её играть) → голос Google de-DE → голос браузера. */
function speakDe(t: string, url?: string) {
  stopAll()
  const token = ++playToken
  const browser = () => tts(t, 'de')
  const natural = () => playChunks(chunks(t), 'de', browser, token)
  if (url && (canOgg || !/\.og[ga]$/i.test(url))) return playUrl(url, natural, token)
  natural()
}

function chunks(t: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const part of t.split(/(?<=[.!?;,:])\s+|\n+/)) {
    if ((cur + ' ' + part).trim().length > 190 && cur) (out.push(cur.trim()), (cur = ''))
    cur += ' ' + part
    while (cur.trim().length > 190) (out.push(cur.trim().slice(0, 190)), (cur = cur.trim().slice(190)))
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
function playChunks(list: string[], accent: 'uk' | 'us' | 'de', onFail: () => void, token: number) {
  if (!list.length || token !== playToken) return
  playUrl(ttsUrl(list[0], accent), onFail, token, () => playChunks(list.slice(1), accent, () => {}, token))
}

/** Вариант записи по имени файла словаря (…-uk.mp3 / …-us.mp3). */
function urlAccent(url: string): 'uk' | 'us' | '' {
  if (/-(uk|au)\b/.test(url)) return 'uk'
  if (/-us\b/.test(url)) return 'us'
  return ''
}
export function ttsUrl(text: string, accent: 'uk' | 'us' | 'de') {
  return `/api/tts?lang=${accent}&q=${encodeURIComponent(text.slice(0, 200))}`
}

function tts(text: string, accent: 'uk' | 'us' | 'de') {
  if (!('speechSynthesis' in window)) return
  speechSynthesis.cancel()
  if (!voices.length) loadVoices()
  const lang = accent === 'de' ? 'de-DE' : accent === 'uk' ? 'en-GB' : 'en-US'
  const u = new SpeechSynthesisUtterance(text)
  u.lang = lang
  const norm = (l: string) => l.replace('_', '-').toLowerCase()
  const exact = voices.filter((v) => norm(v.lang) === lang.toLowerCase())
  const v =
    exact.find((v) => /google|natural|online/i.test(v.name)) ||
    exact[0] ||
    voices.find((v) => norm(v.lang).startsWith(accent === 'de' ? 'de' : 'en'))
  if (v) u.voice = v
  u.rate = 0.92
  // Chrome иногда «залипает» после cancel(): небольшая пауза помогает
  setTimeout(() => speechSynthesis.speak(u), 60)
}

export function oxfordUrl(w: string) {
  return 'https://www.oxfordlearnersdictionaries.com/search/english/?q=' + encodeURIComponent(w.trim())
}
export function cambridgeUrl(w: string) {
  return 'https://dictionary.cambridge.org/dictionary/english-russian/' + encodeURIComponent(w.trim().toLowerCase().replace(/\s+/g, '-'))
}

/** Ссылки на онлайн-словари для текущего языка (как Oxford и Cambridge для английского). */
export function dictLinks(w: string): { name: string; url: string }[] {
  if (getLang() === 'de')
    return [
      { name: 'Duden', url: dudenUrl(w) },
      { name: 'DWDS', url: dwdsUrl(w) },
      { name: 'PONS', url: ponsUrl(w) },
      { name: 'LEO', url: leoUrl(w) },
    ]
  return [
    { name: 'Oxford', url: oxfordUrl(w) },
    { name: 'Cambridge', url: cambridgeUrl(w) },
  ]
}

export { splitArticle }

/** Запись в выбранном в настройках варианте (британский или американский), если она есть */
export function prefAudio(w: { audio_uk?: string; audio_us?: string }) {
  return defaultVoice() === 'us' ? w.audio_us || w.audio_uk : w.audio_uk || w.audio_us
}
