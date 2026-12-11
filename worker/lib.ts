export interface Env {
  DB: D1Database
  BACKUP_DB?: D1Database
  FILES?: R2Bucket
  ASSETS: Fetcher
  PASSWORD_VIEW_KEY?: string
  BACKUP_API_TOKEN?: string
}

export type User = { id: number; login: string; name: string; is_admin: number }

export const now = () => Date.now()

/** Нормализованная строка для поиска: нижний регистр, ё → е */
export function norm(...parts: unknown[]): string {
  return parts
    .filter((p) => p !== null && p !== undefined)
    .map((p) => String(p))
    .join(' • ')
    .toLowerCase()
    .replace(/ё/g, 'е')
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim()
}

// ---------- crypto ----------
const enc = new TextEncoder()
const dec = new TextDecoder()

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16)
  return out
}
function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}
function unb64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function randomHex(bytes = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)))
}

export async function sha256(s: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(s)))
}

// Небольшое число итераций, чтобы уложиться в лимит CPU бесплатного тарифа Workers.
const PBKDF2_ITER = 20000

export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex) as Uint8Array<ArrayBuffer>, iterations: PBKDF2_ITER },
    key,
    256,
  )
  return toHex(bits)
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode('pw-view:' + secret))
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptPassword(password: string, secret?: string): Promise<string | null> {
  if (!secret) return null
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(password)))
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv)
  out.set(ct, iv.length)
  return b64(out)
}

export async function decryptPassword(blob: string | null, secret?: string): Promise<string | null> {
  if (!blob || !secret) return null
  try {
    const bytes = unb64(blob)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await aesKey(secret), bytes.slice(12))
    return dec.decode(pt)
  } catch {
    return null
  }
}

// ---------- SQL helpers ----------
// D1: максимум 100 параметров в одном запросе и 50 запросов за вызов на бесплатном тарифе.
export function insertStatements(db: D1Database, table: string, cols: string[], rows: unknown[][], returning = false): D1PreparedStatement[] {
  const per = Math.max(1, Math.floor(100 / cols.length))
  const stmts: D1PreparedStatement[] = []
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per)
    const ph = chunk.map(() => '(' + cols.map(() => '?').join(',') + ')').join(',')
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES ${ph}${returning ? ' RETURNING *' : ''}`
    stmts.push(db.prepare(sql).bind(...chunk.flat().map((v) => (v === undefined ? null : v))))
  }
  return stmts
}

/** Таблицы, которые попадают в резервную копию (кроме содержимого файлов) */
export const BACKUP_TABLES: Record<string, string[]> = {
  users: ['id', 'login', 'name', 'pass_hash', 'pass_salt', 'pass_enc', 'is_admin', 'approved', 'created_at', 'last_login'],
  words: ['id', 'user_id', 'word', 'translation', 'transcription_uk', 'transcription_us', 'audio_uk', 'audio_us', 'pos', 'level', 'definition', 'example', 'tags', 'notes', 'status', 'starred', 'lang', 'gender', 'plural', 'search', 'created_at', 'updated_at'],
  sets: ['id', 'user_id', 'lang', 'title', 'description', 'search', 'created_at', 'updated_at'],
  cards: ['id', 'set_id', 'user_id', 'term', 'definition', 'word_id', 'position', 'starred', 'progress'],
  folders: ['id', 'user_id', 'lang', 'kind', 'parent_id', 'name', 'position', 'created_at'],
  rules: ['id', 'user_id', 'lang', 'folder_id', 'title', 'content_html', 'tags', 'search', 'created_at', 'updated_at'],
  films: ['id', 'user_id', 'lang', 'folder_id', 'title', 'file_id', 'file_name', 'slides', 'pair_offset', 'kind', 'url', 'pinned', 'search', 'created_at', 'updated_at'],
  files: ['id', 'user_id', 'name', 'mime', 'size', 'storage', 'chunks', 'gh_backed', 'created_at'],
  settings: ['key', 'value'],
}

export async function dumpAll(db: D1Database, userId?: number) {
  const tables: Record<string, unknown[]> = {}
  for (const [t, cols] of Object.entries(BACKUP_TABLES)) {
    if (userId !== undefined) {
      if (t === 'settings') continue
      if (t === 'users') {
        const r = await db.prepare('SELECT id, login, name, is_admin, created_at FROM users WHERE id = ?').bind(userId).all()
        tables[t] = r.results
        continue
      }
      const r = await db.prepare(`SELECT ${cols.join(',')} FROM ${t} WHERE user_id = ?`).bind(userId).all()
      tables[t] = r.results
    } else {
      const r = await db.prepare(`SELECT ${cols.join(',')} FROM ${t}`).all()
      tables[t] = r.results
    }
  }
  return { app: 'english-vocab', version: 1, created_at: new Date().toISOString(), scope: userId ? 'user' : 'full', tables }
}

// ---------- файлы ----------
const CHUNK = 1_000_000

export async function putFile(env: Env, id: string, data: ArrayBuffer): Promise<{ storage: string; chunks: number }> {
  if (env.FILES) {
    await env.FILES.put(id, data)
    return { storage: 'r2', chunks: 0 }
  }
  const stmts: D1PreparedStatement[] = []
  const bytes = new Uint8Array(data)
  let idx = 0
  for (let off = 0; off < bytes.length || idx === 0; off += CHUNK) {
    stmts.push(env.DB.prepare('INSERT OR REPLACE INTO file_chunks (file_id, idx, data) VALUES (?,?,?)').bind(id, idx, bytes.slice(off, off + CHUNK).buffer))
    idx++
    if (bytes.length === 0) break
  }
  // по несколько кусков за раз
  for (let i = 0; i < stmts.length; i += 10) await env.DB.batch(stmts.slice(i, i + 10))
  return { storage: 'd1', chunks: idx }
}

export async function getFile(env: Env, row: { id: string; storage: string; chunks: number }): Promise<ReadableStream | ArrayBuffer | null> {
  if (row.storage === 'r2') {
    if (!env.FILES) return null
    const obj = await env.FILES.get(row.id)
    return obj ? obj.body : null
  }
  const parts: Uint8Array[] = []
  let total = 0
  for (let i = 0; i < row.chunks; i++) {
    const r = await env.DB.prepare('SELECT data FROM file_chunks WHERE file_id = ? AND idx = ?').bind(row.id, i).first<{ data: ArrayBuffer | number[] }>()
    if (!r) return null
    const u = r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : new Uint8Array(r.data as number[])
    parts.push(u)
    total += u.length
  }
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out.buffer
}

export async function deleteFile(env: Env, id: string) {
  const row = await env.DB.prepare('SELECT storage FROM files WHERE id = ?').bind(id).first<{ storage: string }>()
  if (!row) return
  if (row.storage === 'r2' && env.FILES) await env.FILES.delete(id)
  await env.DB.batch([env.DB.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(id), env.DB.prepare('DELETE FROM files WHERE id = ?').bind(id)])
}

// ---------- резервные копии в отдельную базу ----------
const PART = 400_000
const KEEP = 30

export async function runBackup(env: Env, kind: string): Promise<{ id: string; parts: number; bytes: number } | null> {
  if (!env.BACKUP_DB) return null
  const data = await dumpAll(env.DB)
  const json = JSON.stringify(data)
  const id = new Date().toISOString().replace(/[:.]/g, '-')
  const t = now()
  const stmts: D1PreparedStatement[] = []
  for (let i = 0, p = 0; i < json.length; i += PART, p++) {
    stmts.push(env.BACKUP_DB.prepare('INSERT INTO backups (id, part, created_at, kind, data) VALUES (?,?,?,?,?)').bind(id, p, t, kind, json.slice(i, i + PART)))
  }
  for (let i = 0; i < stmts.length; i += 10) await env.BACKUP_DB.batch(stmts.slice(i, i + 10))
  // удаляем старые, оставляем последние KEEP
  await env.BACKUP_DB.prepare(
    `DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups GROUP BY id ORDER BY MAX(created_at) DESC LIMIT ${KEEP})`,
  ).run()
  return { id, parts: stmts.length, bytes: json.length }
}
