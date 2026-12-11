import { getLang } from './lang'
export class ApiError extends Error {
  status: number
  constructor(msg: string, status: number) {
    super(msg)
    this.status = status
  }
}

// Запасная копия входа: если телефон потерял cookie, сервер узнает человека по этому токену.
const TOKEN_KEY = 'vs-token'
export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}
export function setToken(t?: string) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {}
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData; raw?: BodyInit } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method || (opts.body || opts.form || opts.raw ? 'POST' : 'GET'), credentials: 'same-origin' }
  if (opts.form) init.body = opts.form
  else if (opts.raw !== undefined) init.body = opts.raw
  else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body)
    init.headers = { 'content-type': 'application/json' }
  }
  const tok = getToken()
  init.headers = { ...(init.headers as Record<string, string>), 'x-lang': getLang(), ...(tok ? { 'x-session': tok } : {}) }
  const res = await fetch('/api' + path, init)
  const ct = res.headers.get('content-type') || ''
  const data: any = ct.includes('json') ? await res.json() : null
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') window.dispatchEvent(new Event('auth-lost'))
    throw new ApiError((data && data.error) || `Ошибка ${res.status}`, res.status)
  }
  if (data && /^\/(auth\/login|auth\/register|setup)$/.test(path)) setToken(typeof data.token === 'string' ? data.token : undefined)
  return data as T
}

export type User = { id: number; login: string; name: string; is_admin: number }

export type Word = {
  id: number
  word: string
  translation: string
  transcription_uk: string
  transcription_us: string
  gender?: '' | 'm' | 'f' | 'n' | 'pl'
  plural?: string
  audio_uk: string
  audio_us: string
  pos: string
  level: string
  definition: string
  example: string
  tags: string
  notes: string
  status: number
  starred: number
  created_at: number
  updated_at: number
}

export type CardSet = { id: number; title: string; description: string; count: number; learned: number; updated_at: number; created_at: number }
export type Card = { id?: number; term: string; definition: string; word_id?: number | null; starred?: number; progress?: number }
export type Folder = { id: number; kind: string; parent_id: number | null; name: string; position: number }
export type RuleMeta = { id: number; folder_id: number | null; title: string; tags: string; preview: string; updated_at: number; created_at: number }
export type Rule = RuleMeta & { content_html: string }
export type FilmKind = 'ppt' | 'file' | 'link'
export type FilmMeta = { id: number; folder_id: number | null; title: string; file_id: string | null; file_name: string; slide_count: number; pair_offset: number; size: number | null; mime?: string | null; kind: FilmKind; url: string; pinned?: number; created_at: number }
export type Film = FilmMeta & { slides: string[] }

export const STATUS = ['Новое', 'Учу', 'Выучено']
export const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
export const POS_RU: Record<string, string> = {
  noun: 'сущ.',
  verb: 'глаг.',
  adjective: 'прил.',
  adverb: 'нареч.',
  pronoun: 'местоим.',
  preposition: 'предлог',
  conjunction: 'союз',
  interjection: 'межд.',
  determiner: 'опред.',
  phrase: 'фраза',
  'phrasal verb': 'фраз. глаг.',
  idiom: 'идиома',
  number: 'числ.',
}

export function fmtDate(t: number) {
  return new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return `${n} ${one}`
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return `${n} ${few}`
  return `${n} ${many}`
}
