import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import {
  type Env,
  type User,
  now,
  norm,
  stripHtml,
  randomHex,
  sha256,
  hashPassword,
  safeEqual,
  encryptPassword,
  decryptPassword,
  insertStatements,
  BACKUP_TABLES,
  dumpAll,
  putFile,
  getFile,
  deleteFile,
  runBackup,
} from './lib'

type Vars = { user: User; lang: 'en' | 'de'; realAdmin?: User }
type C = Context<{ Bindings: Env; Variables: Vars }>

const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath('/api')
const SESSION_COOKIE = 'vs'
const SESSION_DAYS = 60

const bad = (c: C, msg: string, status: 400 | 401 | 403 | 404 | 409 = 400) => c.json({ error: msg }, status)

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Ошибка сервера: ' + (err instanceof Error ? err.message : String(err)) }, 500)
})

// ---------------- auth ----------------
// remember = «Запомнить меня»: 60 дней. Иначе вход живёт до закрытия браузера (максимум 12 часов).
async function createSession(c: C, userId: number, remember = true): Promise<string> {
  const token = randomHex(32)
  const ttl = remember ? SESSION_DAYS * 864e5 : 12 * 3600e3
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
    .bind(await sha256(token), userId, now() + ttl)
    .run()
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    ...(remember ? { maxAge: SESSION_DAYS * 86400 } : {}),
  })
  return token
}

// Телефоны (Chrome на iPhone, ярлык на экране «Домой», режим экономии) иногда теряют cookie.
// Поэтому браузер хранит копию токена у себя и присылает её заголовком X-Session.
function sessionToken(c: C) {
  return getCookie(c, SESSION_COOKIE) || c.req.header('x-session') || ''
}

async function makeUserRow(env: Env, password: string) {
  const salt = randomHex(16)
  return { salt, hash: await hashPassword(password, salt), enc: await encryptPassword(password, env.PASSWORD_VIEW_KEY) }
}

function validLogin(login: string) {
  return /^[\p{L}\p{N}._-]{2,40}$/u.test(login)
}

app.get('/setup', async (c) => {
  const r = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  return c.json({ needsSetup: !r || r.n === 0 })
})

app.post('/setup', async (c) => {
  const r = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  if (r && r.n > 0) return bad(c, 'Администратор уже создан', 409)
  const { login, password, name } = await c.req.json<{ login: string; password: string; name?: string }>()
  if (!validLogin(login || '')) return bad(c, 'Логин: 2–40 символов, буквы, цифры, точка, дефис')
  if (!password || password.length < 4) return bad(c, 'Пароль должен быть не короче 4 символов')
  const p = await makeUserRow(c.env, password)
  const u = await c.env.DB.prepare('INSERT INTO users (login, name, pass_hash, pass_salt, pass_enc, is_admin, created_at) VALUES (?,?,?,?,?,1,?) RETURNING id')
    .bind(login.trim(), name || login, p.hash, p.salt, p.enc, now())
    .first<{ id: number }>()
  const token = await createSession(c as C, u!.id)
  return c.json({ ok: true, token })
})

app.post('/auth/login', async (c) => {
  const { login, password, remember } = await c.req.json<{ login: string; password: string; remember?: boolean }>()
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE login = ?').bind((login || '').trim()).first<any>()
  if (!u || !safeEqual(await hashPassword(password || '', u.pass_salt), u.pass_hash)) return bad(c, 'Неверный логин или пароль', 401)
  if (u.approved === 0) return bad(c, 'Этот аккаунт заблокирован администратором.', 403)
  // если включили показ паролей позже — сохраняем зашифрованную копию при входе
  const extra = !u.pass_enc && c.env.PASSWORD_VIEW_KEY ? await encryptPassword(password, c.env.PASSWORD_VIEW_KEY) : u.pass_enc
  await c.env.DB.prepare('UPDATE users SET last_login = ?, pass_enc = ? WHERE id = ?').bind(now(), extra, u.id).run()
  const token = await createSession(c as C, u.id, remember !== false)
  return c.json({ ok: true, token: remember !== false ? token : undefined })
})

// Регистрация открытая: аккаунт создаётся и сразу входит. Администратор может заблокировать (approved = 0).
app.post('/auth/register', async (c) => {
  const { login, password, name } = await c.req.json<{ login: string; password: string; name?: string }>()
  const l = (login || '').trim()
  if (!validLogin(l)) return bad(c, 'Логин: от 2 до 40 символов, буквы, цифры, точка или дефис')
  if (!password || password.length < 4) return bad(c, 'Пароль должен быть не короче 4 символов')
  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE login = ?').bind(l).first()
  if (exists) return bad(c, 'Такой логин уже занят. Придумайте другой.', 409)
  const p = await makeUserRow(c.env, password)
  const t = now()
  const u = await c.env.DB.prepare('INSERT INTO users (login, name, pass_hash, pass_salt, pass_enc, is_admin, approved, created_at, last_login) VALUES (?,?,?,?,?,0,1,?,?) RETURNING id')
    .bind(l, (name || '').trim().slice(0, 60) || l, p.hash, p.salt, p.enc, t, t)
    .first<{ id: number }>()
  const token = await createSession(c as C, u!.id, true)
  return c.json({ ok: true, token })
})

app.post('/auth/logout', async (c) => {
  const t = sessionToken(c as C)
  if (t) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run()
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

// Публичные маршруты выше. Ниже — служебный доступ для GitHub Actions по токену.
async function backupTokenOk(c: C) {
  const h = c.req.header('authorization') || ''
  const tok = c.env.BACKUP_API_TOKEN
  return !!tok && tok.length >= 16 && safeEqual(h, 'Bearer ' + tok)
}

app.get('/backup/export', async (c) => {
  if (!(await backupTokenOk(c as C))) return bad(c, 'Нет доступа', 401)
  return c.json(await dumpAll(c.env.DB))
})
app.get('/backup/file/:id', async (c) => {
  if (!(await backupTokenOk(c as C))) return bad(c, 'Нет доступа', 401)
  return sendFile(c as C, c.req.param('id'), false)
})

// Все остальные маршруты требуют входа
app.use('*', async (c, next) => {
  const fromCookie = getCookie(c, SESSION_COOKIE)
  const t = fromCookie || c.req.header('x-session') || ''
  if (!t) return bad(c as C, 'Нужно войти', 401)
  const th = await sha256(t)
  const u = await c.env.DB.prepare(
    'SELECT u.id, u.login, u.name, u.is_admin, s.expires_at AS exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.approved = 1',
  )
    .bind(th, now())
    .first<User & { exp: number }>()
  if (!u) return bad(c as C, 'Нужно войти', 401)
  // Скользящий вход: пока человек пользуется сайтом, «Запомнить меня» продлевается ещё на 60 дней
  // (не чаще раза в сутки). Короткие входы без галочки (до 12 часов) не трогаем.
  const left = u.exp - now()
  if (left > 864e5 && (left < SESSION_DAYS * 864e5 - 864e5 || !fromCookie)) {
    await c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(now() + SESSION_DAYS * 864e5, th).run()
    setCookie(c, SESSION_COOKIE, t, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: SESSION_DAYS * 86400 })
  }
  const { exp: _exp, ...user } = u
  c.set('user', user)
  // Администратор может работать в чужом аккаунте («Войти как»): браузер ставит cookie vs_act с id человека.
  // Проверяем, что настоящий вошедший — администратор; админка при этом недоступна, пока не вернётся в свой аккаунт.
  const act = Number(c.req.header('x-act-as') || getCookie(c, 'vs_act') || 0)
  if (act && user.is_admin && act !== user.id) {
    const target = await c.env.DB.prepare('SELECT id, login, name, is_admin FROM users WHERE id = ?').bind(act).first<User>()
    if (target) {
      c.set('realAdmin', user)
      c.set('user', { ...target, is_admin: 0 })
    }
  }
  // Какой словарь открыт: английский или немецкий. Браузер присылает заголовок X-Lang.
  c.set('lang', c.req.header('x-lang') === 'de' ? 'de' : 'en')
  await next()
})

app.get('/auth/me', (c) => c.json({ user: c.get('user'), actingAs: c.get('realAdmin') ? { adminName: c.get('realAdmin')!.name || c.get('realAdmin')!.login } : null, passwordView: !!c.env.PASSWORD_VIEW_KEY, storage: c.env.FILES ? 'r2' : 'd1' }))

app.post('/auth/password', async (c) => {
  const { oldPassword, newPassword } = await c.req.json<{ oldPassword: string; newPassword: string }>()
  const u = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(c.get('user').id).first<any>()
  if (!safeEqual(await hashPassword(oldPassword || '', u.pass_salt), u.pass_hash)) return bad(c as C, 'Текущий пароль неверный')
  if (!newPassword || newPassword.length < 4) return bad(c as C, 'Пароль должен быть не короче 4 символов')
  const p = await makeUserRow(c.env, newPassword)
  await c.env.DB.prepare('UPDATE users SET pass_hash=?, pass_salt=?, pass_enc=? WHERE id=?').bind(p.hash, p.salt, p.enc, u.id).run()
  return c.json({ ok: true })
})

// ---------------- admin ----------------
const admin = new Hono<{ Bindings: Env; Variables: Vars }>()
admin.use('*', async (c, next) => {
  if (!c.get('user').is_admin) return c.json({ error: 'Только для администратора' }, 403)
  await next()
})

admin.get('/users', async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT u.id, u.login, u.name, u.is_admin, u.approved, u.created_at, u.last_login, (u.pass_enc IS NOT NULL) AS has_view,
      (SELECT COUNT(*) FROM words w WHERE w.user_id = u.id) AS words,
      (SELECT COUNT(*) FROM sets s WHERE s.user_id = u.id) AS sets,
      (SELECT COUNT(*) FROM rules r WHERE r.user_id = u.id) AS rules,
      (SELECT COUNT(*) FROM films f WHERE f.user_id = u.id) AS films
     FROM users u ORDER BY u.approved DESC, u.id`,
  ).all()
  return c.json({ users: r.results })
})

// Отправить слова другому человеку (копии, в текущий язык). Слова, которые у него уже есть, пропускаем.
admin.post('/users/:id/words', async (c) => {
  const to = Number(c.req.param('id'))
  const u = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(to).first()
  if (!u) return c.json({ error: 'Пользователь не найден' }, 404)
  const b = await c.req.json<any>()
  const items: any[] = (Array.isArray(b.words) ? b.words : []).slice(0, 2000)
  const lang = c.get('lang')
  const have = await c.env.DB.prepare('SELECT lower(word) AS w FROM words WHERE user_id = ? AND lang = ?').bind(to, lang).all<{ w: string }>()
  const seen = new Set(have.results.map((r) => r.w))
  const t = now()
  const rows: unknown[][] = []
  for (const it of items) {
    const v = wordValues({ ...it, status: 0, starred: 0 })
    const k = String(v.word).toLowerCase()
    if (!v.word || seen.has(k)) continue
    seen.add(k)
    rows.push([to, lang, ...WORD_FIELDS.map((f) => v[f]), v.search, t + rows.length, t + rows.length])
  }
  const stmts = insertStatements(c.env.DB, 'words', ['user_id', 'lang', ...WORD_FIELDS, 'search', 'created_at', 'updated_at'], rows)
  for (let i = 0; i < stmts.length; i += 40) await c.env.DB.batch(stmts.slice(i, i + 40))
  return c.json({ added: rows.length, skipped: items.length - rows.length })
})

admin.post('/users/:id/ban', async (c) => {
  const id = Number(c.req.param('id'))
  const { banned } = await c.req.json<{ banned: boolean }>()
  if (id === c.get('user').id) return bad(c as C, 'Нельзя заблокировать самого себя')
  const target = await c.env.DB.prepare('SELECT is_admin FROM users WHERE id = ?').bind(id).first<{ is_admin: number }>()
  if (!target) return bad(c as C, 'Пользователь не найден', 404)
  await c.env.DB.prepare('UPDATE users SET approved = ? WHERE id = ?').bind(banned ? 0 : 1, id).run()
  if (banned) await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id).run()
  return c.json({ ok: true })
})
admin.post('/users/:id/approve', async (c) => {
  await c.env.DB.prepare('UPDATE users SET approved = 1 WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.json({ ok: true })
})

admin.post('/users', async (c) => {
  const { login, password, name, is_admin } = await c.req.json<any>()
  if (!validLogin(login || '')) return c.json({ error: 'Логин: 2–40 символов, буквы, цифры, точка, дефис' }, 400)
  if (!password || password.length < 4) return c.json({ error: 'Пароль должен быть не короче 4 символов' }, 400)
  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE login = ?').bind(login.trim()).first()
  if (exists) return c.json({ error: 'Такой логин уже есть' }, 409)
  const p = await makeUserRow(c.env, password)
  await c.env.DB.prepare('INSERT INTO users (login, name, pass_hash, pass_salt, pass_enc, is_admin, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(login.trim(), name || login, p.hash, p.salt, p.enc, is_admin ? 1 : 0, now())
    .run()
  return c.json({ ok: true })
})

admin.patch('/users/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const b = await c.req.json<any>()
  if (b.name !== undefined) await c.env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(String(b.name), id).run()
  if (b.is_admin !== undefined) {
    if (id === c.get('user').id && !b.is_admin) return c.json({ error: 'Нельзя снять права администратора с себя' }, 400)
    await c.env.DB.prepare('UPDATE users SET is_admin=? WHERE id=?').bind(b.is_admin ? 1 : 0, id).run()
  }
  if (b.login !== undefined) {
    if (!validLogin(b.login)) return c.json({ error: 'Некорректный логин' }, 400)
    await c.env.DB.prepare('UPDATE users SET login=? WHERE id=?').bind(String(b.login).trim(), id).run()
  }
  return c.json({ ok: true })
})

admin.post('/users/:id/password', async (c) => {
  const id = Number(c.req.param('id'))
  const { password } = await c.req.json<{ password: string }>()
  if (!password || password.length < 4) return c.json({ error: 'Пароль должен быть не короче 4 символов' }, 400)
  const p = await makeUserRow(c.env, password)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass_hash=?, pass_salt=?, pass_enc=? WHERE id=?').bind(p.hash, p.salt, p.enc, id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

admin.get('/users/:id/password', async (c) => {
  const r = await c.env.DB.prepare('SELECT pass_enc FROM users WHERE id = ?').bind(Number(c.req.param('id'))).first<{ pass_enc: string | null }>()
  if (!c.env.PASSWORD_VIEW_KEY) return c.json({ error: 'Показ паролей не включён (нет секрета PASSWORD_VIEW_KEY)' }, 400)
  const pw = await decryptPassword(r?.pass_enc ?? null, c.env.PASSWORD_VIEW_KEY)
  if (!pw) return c.json({ error: 'Пароль ещё не сохранён. Он появится после следующего входа пользователя или после сброса.' }, 404)
  return c.json({ password: pw })
})

admin.delete('/users/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (id === c.get('user').id) return c.json({ error: 'Нельзя удалить себя' }, 400)
  const files = await c.env.DB.prepare('SELECT id FROM files WHERE user_id = ?').bind(id).all<{ id: string }>()
  for (const f of files.results) await deleteFile(c.env, f.id)
  await c.env.DB.batch(
    ['words', 'cards', 'sets', 'folders', 'rules', 'films', 'sessions'].map((t) => c.env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(id)).concat([c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id)]),
  )
  return c.json({ ok: true })
})

admin.get('/export', async (c) => c.json(await dumpAll(c.env.DB)))

admin.get('/backups', async (c) => {
  if (!c.env.BACKUP_DB) return c.json({ backups: [], configured: false })
  const r = await c.env.BACKUP_DB.prepare('SELECT id, kind, MAX(created_at) AS created_at, COUNT(*) AS parts, SUM(LENGTH(data)) AS size FROM backups GROUP BY id ORDER BY created_at DESC').all()
  return c.json({ backups: r.results, configured: true })
})

admin.post('/backups', async (c) => {
  const r = await runBackup(c.env, 'manual')
  if (!r) return c.json({ error: 'База для резервных копий не подключена' }, 400)
  return c.json(r)
})

admin.get('/backups/:id', async (c) => {
  if (!c.env.BACKUP_DB) return c.json({ error: 'нет базы копий' }, 400)
  const r = await c.env.BACKUP_DB.prepare('SELECT data FROM backups WHERE id = ? ORDER BY part').bind(c.req.param('id')).all<{ data: string }>()
  if (!r.results.length) return c.json({ error: 'Копия не найдена' }, 404)
  return new Response(r.results.map((x) => x.data).join(''), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="backup-${c.req.param('id')}.json"` },
  })
})

// Восстановление: сначала /restore/begin (очищает данные), затем порции строк /restore/rows, затем файлы /restore/file/:id
admin.post('/restore/begin', async (c) => {
  const tables = Object.keys(BACKUP_TABLES)
  // users не очищаем сразу (иначе текущий вход админа пропадёт) — лишних удалим в /restore/finish.
  // files тоже сохраняем: содержимое файлов уже лежит в хранилище.
  await c.env.DB.batch(tables.filter((t) => t !== 'files' && t !== 'users').map((t) => c.env.DB.prepare(`DELETE FROM ${t}`)))
  return c.json({ ok: true })
})

admin.post('/restore/finish', async (c) => {
  const { userIds } = await c.req.json<{ userIds: number[] }>()
  const ids = (userIds || []).map(Number).filter(Boolean)
  if (!ids.length) return c.json({ error: 'В копии нет пользователей' }, 400)
  await c.env.DB.prepare(`DELETE FROM users WHERE id NOT IN (${ids.map(() => '?').join(',')})`).bind(...ids).run()
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users)`).run()
  return c.json({ ok: true })
})

admin.post('/restore/rows', async (c) => {
  const { table, rows } = await c.req.json<{ table: string; rows: Record<string, unknown>[] }>()
  const cols = BACKUP_TABLES[table]
  if (!cols) return c.json({ error: 'Неизвестная таблица ' + table }, 400)
  if (!Array.isArray(rows) || rows.length > 400) return c.json({ error: 'Слишком большая порция' }, 400)
  if (!rows.length) return c.json({ ok: true, inserted: 0 })
  const present = cols.filter((col) => rows.some((r) => col in r))
  const values = rows.map((r) => present.map((col) => (r[col] === undefined ? null : r[col])))
  const verb = table === 'files' || table === 'settings' || table === 'users' ? 'INSERT OR REPLACE' : 'INSERT'
  const stmts = insertStatements(c.env.DB, table, present, values).map((s) => s)
  // INSERT OR REPLACE для files/settings
  if (verb !== 'INSERT') {
    const per = Math.max(1, Math.floor(100 / present.length))
    const s2: D1PreparedStatement[] = []
    for (let i = 0; i < values.length; i += per) {
      const chunk = values.slice(i, i + per)
      s2.push(
        c.env.DB.prepare(`INSERT OR REPLACE INTO ${table} (${present.join(',')}) VALUES ${chunk.map(() => '(' + present.map(() => '?').join(',') + ')').join(',')}`).bind(
          ...chunk.flat(),
        ),
      )
    }
    await c.env.DB.batch(s2)
  } else {
    await c.env.DB.batch(stmts)
  }
  return c.json({ ok: true, inserted: rows.length })
})

admin.get('/restore/missing-files', async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT f.id, f.name FROM files f WHERE (f.storage = 'd1' AND (SELECT COUNT(*) FROM file_chunks k WHERE k.file_id = f.id) < f.chunks) OR (f.storage = 'r2' AND ?)`,
  )
    .bind(c.env.FILES ? 0 : 1)
    .all<{ id: string; name: string }>()
  let missing = r.results
  if (c.env.FILES) {
    const r2 = await c.env.DB.prepare(`SELECT id, name FROM files WHERE storage = 'r2'`).all<{ id: string; name: string }>()
    for (const f of r2.results) if (!(await c.env.FILES.head(f.id))) missing.push(f)
  }
  return c.json({ missing })
})

admin.put('/restore/file/:id', async (c) => {
  const id = c.req.param('id')
  const row = await c.env.DB.prepare('SELECT id FROM files WHERE id = ?').bind(id).first()
  if (!row) return c.json({ error: 'Файл не найден в данных' }, 404)
  const buf = await c.req.arrayBuffer()
  const s = await putFile(c.env, id, buf)
  await c.env.DB.prepare('UPDATE files SET storage=?, chunks=?, size=? WHERE id=?').bind(s.storage, s.chunks, buf.byteLength, id).run()
  return c.json({ ok: true })
})

app.route('/admin', admin)

// ---------------- export for user ----------------
app.get('/export/me', async (c) => c.json(await dumpAll(c.env.DB, c.get('user').id)))

// ---------------- words ----------------
const WORD_FIELDS = ['word', 'translation', 'transcription_uk', 'transcription_us', 'audio_uk', 'audio_us', 'pos', 'level', 'definition', 'example', 'tags', 'notes', 'status', 'starred', 'gender', 'plural'] as const

function wordValues(b: any) {
  const v: Record<string, unknown> = {}
  for (const f of WORD_FIELDS) {
    if (f === 'status' || f === 'starred') v[f] = Number(b[f] || 0)
    else v[f] = String(b[f] ?? '').slice(0, 5000)
  }
  v.word = String(v.word).trim()
  v.gender = ['m', 'f', 'n', 'pl'].includes(String(b.gender)) ? String(b.gender) : ''
  v.plural = String(b.plural ?? '').slice(0, 200)
  v.search = norm(v.word, v.translation, v.definition, v.example, v.tags, v.notes, v.pos, v.level, v.plural)
  return v
}

app.get('/words', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM words WHERE user_id = ? AND lang = ? ORDER BY created_at DESC').bind(c.get('user').id, c.get('lang')).all()
  return c.json({ words: r.results })
})

app.post('/words', async (c) => {
  const b = await c.req.json<any>()
  const items: any[] = Array.isArray(b.words) ? b.words : [b]
  if (items.length > 160) return bad(c as C, 'Не больше 160 слов за один запрос')
  const t = now()
  const uid = c.get('user').id
  const rows = items
    .map(wordValues)
    .filter((v) => v.word)
    .map((v, i) => [uid, c.get('lang'), ...WORD_FIELDS.map((f) => v[f]), v.search, t + i, t + i])
  if (!rows.length) return bad(c as C, 'Пустое слово')
  const stmts = insertStatements(c.env.DB, 'words', ['user_id', 'lang', ...WORD_FIELDS, 'search', 'created_at', 'updated_at'], rows, true)
  const out: unknown[] = []
  for (let i = 0; i < stmts.length; i += 40) {
    const res = await c.env.DB.batch(stmts.slice(i, i + 40))
    for (const r of res) out.push(...(r.results as unknown[]))
  }
  return c.json({ words: out })
})

app.put('/words/:id', async (c) => {
  const v = wordValues(await c.req.json())
  if (!v.word) return bad(c as C, 'Пустое слово')
  const sets = [...WORD_FIELDS, 'search'].map((f) => `${f} = ?`).join(', ')
  const r = await c.env.DB.prepare(`UPDATE words SET ${sets}, updated_at = ? WHERE id = ? AND user_id = ? RETURNING *`)
    .bind(...[...WORD_FIELDS, 'search'].map((f) => v[f]), now(), Number(c.req.param('id')), c.get('user').id)
    .first()
  if (!r) return bad(c as C, 'Слово не найдено', 404)
  return c.json({ word: r })
})

// массовые действия: удалить / статус / теги
app.post('/words/bulk', async (c) => {
  const { ids, action, value } = await c.req.json<{ ids: number[]; action: string; value?: any }>()
  const uid = c.get('user').id
  const list = (ids || []).map(Number).filter(Boolean).slice(0, 2000)
  if (!list.length) return c.json({ ok: true })
  const stmts: D1PreparedStatement[] = []
  for (let i = 0; i < list.length; i += 90) {
    const chunk = list.slice(i, i + 90)
    const ph = chunk.map(() => '?').join(',')
    if (action === 'delete') stmts.push(c.env.DB.prepare(`DELETE FROM words WHERE user_id = ? AND id IN (${ph})`).bind(uid, ...chunk))
    else if (action === 'status') stmts.push(c.env.DB.prepare(`UPDATE words SET status = ?, updated_at = ? WHERE user_id = ? AND id IN (${ph})`).bind(Number(value), now(), uid, ...chunk))
    else if (action === 'starred') stmts.push(c.env.DB.prepare(`UPDATE words SET starred = ?, updated_at = ? WHERE user_id = ? AND id IN (${ph})`).bind(value ? 1 : 0, now(), uid, ...chunk))
    else if (action === 'level') stmts.push(c.env.DB.prepare(`UPDATE words SET level = ?, updated_at = ? WHERE user_id = ? AND id IN (${ph})`).bind(String(value || ''), now(), uid, ...chunk))
  }
  if (action === 'addTag') {
    const tag = String(value || '').trim().replace(/,/g, ' ')
    if (!tag) return bad(c as C, 'Пустой тег')
    for (let i = 0; i < list.length; i += 90) {
      const chunk = list.slice(i, i + 90)
      stmts.push(
        c.env.DB.prepare(
          `UPDATE words SET tags = CASE WHEN tags = '' THEN ?1 ELSE tags || ', ' || ?1 END, search = search || ' • ' || ?2, updated_at = ?3
           WHERE user_id = ?4 AND (',' || replace(tags, ', ', ',') || ',') NOT LIKE '%,' || ?1 || ',%' AND id IN (${chunk.map((_, k) => '?' + (k + 5)).join(',')})`,
        ).bind(tag, norm(tag), now(), uid, ...chunk),
      )
    }
  }
  for (let i = 0; i < stmts.length; i += 40) await c.env.DB.batch(stmts.slice(i, i + 40))
  return c.json({ ok: true })
})

// ---------------- card sets ----------------
app.get('/sets', async (c) => {
  const r = await c.env.DB.prepare(
    'SELECT s.*, (SELECT COUNT(*) FROM cards k WHERE k.set_id = s.id) AS count, (SELECT COUNT(*) FROM cards k WHERE k.set_id = s.id AND k.progress >= 2) AS learned FROM sets s WHERE s.user_id = ? AND s.lang = ? ORDER BY s.updated_at DESC',
  )
    .bind(c.get('user').id, c.get('lang'))
    .all()
  return c.json({ sets: r.results })
})

app.get('/sets/:id', async (c) => {
  const uid = c.get('user').id
  const s = await c.env.DB.prepare('SELECT * FROM sets WHERE id = ? AND user_id = ?').bind(Number(c.req.param('id')), uid).first()
  if (!s) return bad(c as C, 'Набор не найден', 404)
  const cards = await c.env.DB.prepare('SELECT * FROM cards WHERE set_id = ? ORDER BY position, id').bind(Number(c.req.param('id'))).all()
  return c.json({ set: s, cards: cards.results })
})

async function saveCards(c: C, setId: number, cards: any[]) {
  const uid = c.get('user').id
  await c.env.DB.prepare('DELETE FROM cards WHERE set_id = ?').bind(setId).run()
  const rows = cards
    .filter((k) => String(k.term || '').trim() || String(k.definition || '').trim())
    .slice(0, 400)
    .map((k, i) => [setId, uid, String(k.term || '').slice(0, 3000), String(k.definition || '').slice(0, 3000), k.word_id ? Number(k.word_id) : null, i, k.starred ? 1 : 0, Number(k.progress || 0)])
  const stmts = insertStatements(c.env.DB, 'cards', ['set_id', 'user_id', 'term', 'definition', 'word_id', 'position', 'starred', 'progress'], rows)
  for (let i = 0; i < stmts.length; i += 40) await c.env.DB.batch(stmts.slice(i, i + 40))
  return rows
}

app.post('/sets', async (c) => {
  const b = await c.req.json<any>()
  const title = String(b.title || '').trim() || 'Новый набор'
  const t = now()
  const cards = Array.isArray(b.cards) ? b.cards : []
  const search = norm(title, b.description, ...cards.map((k: any) => `${k.term} ${k.definition}`))
  const s = await c.env.DB.prepare('INSERT INTO sets (user_id, lang, title, description, search, created_at, updated_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
    .bind(c.get('user').id, c.get('lang'), title, String(b.description || ''), search, t, t)
    .first<{ id: number }>()
  await saveCards(c as C, s!.id, cards)
  return c.json({ id: s!.id })
})

app.put('/sets/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const b = await c.req.json<any>()
  const uid = c.get('user').id
  const s = await c.env.DB.prepare('SELECT id FROM sets WHERE id = ? AND user_id = ?').bind(id, uid).first()
  if (!s) return bad(c as C, 'Набор не найден', 404)
  const cards = Array.isArray(b.cards) ? b.cards : []
  const title = String(b.title || '').trim() || 'Без названия'
  await c.env.DB.prepare('UPDATE sets SET title=?, description=?, search=?, updated_at=? WHERE id=?')
    .bind(title, String(b.description || ''), norm(title, b.description, ...cards.map((k: any) => `${k.term} ${k.definition}`)), now(), id)
    .run()
  await saveCards(c as C, id, cards)
  return c.json({ ok: true })
})

app.delete('/sets/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const uid = c.get('user').id
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM cards WHERE set_id = ? AND user_id = ?').bind(id, uid), c.env.DB.prepare('DELETE FROM sets WHERE id = ? AND user_id = ?').bind(id, uid)])
  return c.json({ ok: true })
})

// прогресс заучивания / звёздочки для нескольких карточек
app.post('/cards/progress', async (c) => {
  const { updates } = await c.req.json<{ updates: { id: number; progress?: number; starred?: number }[] }>()
  const uid = c.get('user').id
  const stmts = (updates || []).slice(0, 40).map((u) =>
    c.env.DB.prepare('UPDATE cards SET progress = COALESCE(?, progress), starred = COALESCE(?, starred) WHERE id = ? AND user_id = ?').bind(
      u.progress ?? null,
      u.starred ?? null,
      Number(u.id),
      uid,
    ),
  )
  if (stmts.length) await c.env.DB.batch(stmts)
  return c.json({ ok: true })
})

// ---------------- folders ----------------
app.get('/folders', async (c) => {
  const kind = c.req.query('kind') || 'rules'
  const r = await c.env.DB.prepare('SELECT * FROM folders WHERE user_id = ? AND kind = ? AND lang = ? ORDER BY position, name').bind(c.get('user').id, kind, c.get('lang')).all()
  return c.json({ folders: r.results })
})

app.post('/folders', async (c) => {
  const b = await c.req.json<any>()
  const kind = b.kind === 'films' ? 'films' : 'rules'
  const name = String(b.name || '').trim() || 'Новая папка'
  const uid = c.get('user').id
  const parent = b.parent_id ? Number(b.parent_id) : null
  // если такая папка уже есть — возвращаем её (удобно при загрузке папок)
  const ex = await c.env.DB.prepare('SELECT * FROM folders WHERE user_id = ? AND kind = ? AND lang = ? AND name = ? AND parent_id IS ?').bind(uid, kind, c.get('lang'), name, parent).first()
  if (ex && b.reuse) return c.json({ folder: ex })
  const f = await c.env.DB.prepare('INSERT INTO folders (user_id, lang, kind, parent_id, name, position, created_at) VALUES (?,?,?,?,?,?,?) RETURNING *')
    .bind(uid, c.get('lang'), kind, parent, name, Number(b.position || 0), now())
    .first()
  return c.json({ folder: f })
})

app.put('/folders/:id', async (c) => {
  const b = await c.req.json<any>()
  const id = Number(c.req.param('id'))
  if (b.parent_id !== undefined && Number(b.parent_id) === id) return bad(c as C, 'Нельзя вложить папку саму в себя')
  await c.env.DB.prepare('UPDATE folders SET name = COALESCE(?, name), parent_id = ?, position = COALESCE(?, position) WHERE id = ? AND user_id = ?')
    .bind(b.name ?? null, b.parent_id ? Number(b.parent_id) : null, b.position ?? null, id, c.get('user').id)
    .run()
  return c.json({ ok: true })
})

// удаление папки: содержимое переносится в родительскую папку
app.delete('/folders/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const uid = c.get('user').id
  const f = await c.env.DB.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?').bind(id, uid).first<any>()
  if (!f) return bad(c as C, 'Папка не найдена', 404)
  const table = f.kind === 'films' ? 'films' : 'rules'
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE ${table} SET folder_id = ? WHERE folder_id = ? AND user_id = ?`).bind(f.parent_id, id, uid),
    c.env.DB.prepare('UPDATE folders SET parent_id = ? WHERE parent_id = ? AND user_id = ?').bind(f.parent_id, id, uid),
    c.env.DB.prepare('DELETE FROM folders WHERE id = ?').bind(id),
  ])
  return c.json({ ok: true })
})

// ---------------- rules ----------------
app.get('/rules', async (c) => {
  const r = await c.env.DB.prepare('SELECT id, folder_id, title, tags, created_at, updated_at, substr(search, 1, 300) AS preview FROM rules WHERE user_id = ? AND lang = ? ORDER BY updated_at DESC').bind(c.get('user').id, c.get('lang')).all()
  return c.json({ rules: r.results })
})

app.get('/rules/:id', async (c) => {
  const r = await c.env.DB.prepare('SELECT * FROM rules WHERE id = ? AND user_id = ?').bind(Number(c.req.param('id')), c.get('user').id).first()
  if (!r) return bad(c as C, 'Правило не найдено', 404)
  return c.json({ rule: r })
})

function ruleValues(b: any) {
  const title = String(b.title || '').trim() || 'Без названия'
  const html = String(b.content_html || '').slice(0, 1_000_000)
  const tags = String(b.tags || '')
  return { title, html, tags, folder: b.folder_id ? Number(b.folder_id) : null, search: norm(title, tags, stripHtml(html)) }
}

app.post('/rules', async (c) => {
  const v = ruleValues(await c.req.json())
  const t = now()
  const r = await c.env.DB.prepare('INSERT INTO rules (user_id, lang, folder_id, title, content_html, tags, search, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING *')
    .bind(c.get('user').id, c.get('lang'), v.folder, v.title, v.html, v.tags, v.search, t, t)
    .first()
  return c.json({ rule: r })
})

app.put('/rules/:id', async (c) => {
  const v = ruleValues(await c.req.json())
  const r = await c.env.DB.prepare('UPDATE rules SET folder_id=?, title=?, content_html=?, tags=?, search=?, updated_at=? WHERE id=? AND user_id=? RETURNING *')
    .bind(v.folder, v.title, v.html, v.tags, v.search, now(), Number(c.req.param('id')), c.get('user').id)
    .first()
  if (!r) return bad(c as C, 'Правило не найдено', 404)
  return c.json({ rule: r })
})

app.patch('/rules/:id', async (c) => {
  const b = await c.req.json<any>()
  await c.env.DB.prepare('UPDATE rules SET folder_id = ? WHERE id = ? AND user_id = ?').bind(b.folder_id ? Number(b.folder_id) : null, Number(c.req.param('id')), c.get('user').id).run()
  return c.json({ ok: true })
})

app.delete('/rules/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM rules WHERE id = ? AND user_id = ?').bind(Number(c.req.param('id')), c.get('user').id).run()
  return c.json({ ok: true })
})

// ---------------- films (презентации) ----------------
app.get('/films', async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT f.id, f.folder_id, f.title, f.file_id, f.file_name, f.pair_offset, f.kind, f.url, f.pinned, f.created_at, f.updated_at, json_array_length(f.slides) AS slide_count, fi.size, fi.mime
     FROM films f LEFT JOIN files fi ON fi.id = f.file_id WHERE f.user_id = ? AND f.lang = ? ORDER BY f.pinned DESC, f.title COLLATE NOCASE`,
  )
    .bind(c.get('user').id, c.get('lang'))
    .all()
  return c.json({ films: r.results })
})

app.get('/films/:id', async (c) => {
  const r = await c.env.DB.prepare('SELECT f.*, fi.mime, fi.size FROM films f LEFT JOIN files fi ON fi.id = f.file_id WHERE f.id = ? AND f.user_id = ?').bind(Number(c.req.param('id')), c.get('user').id).first<any>()
  if (!r) return bad(c as C, 'Материал не найден', 404)
  r.slides = JSON.parse(r.slides || '[]')
  return c.json({ film: r })
})

// Загрузка файла частями по 512 КБ: маленькие запросы укладываются в лимиты бесплатного тарифа
// (CPU воркера и размер запроса к D1), а браузер может показать прогресс.
const UP_CHUNK = 512 * 1024
const MAX_FILE = 90 * 1024 * 1024
app.post('/uploads', async (c) => {
  const { name, mime, size } = await c.req.json<{ name: string; mime?: string; size: number }>()
  const n = Number(size)
  if (!name || !Number.isFinite(n) || n < 0) return bad(c as C, 'Нет имени или размера файла')
  if (n > MAX_FILE) return bad(c as C, `Файл «${name}» больше 90 МБ`)
  const id = crypto.randomUUID()
  const chunks = Math.max(1, Math.ceil(n / UP_CHUNK))
  await c.env.DB.prepare("INSERT INTO files (id, user_id, name, mime, size, storage, chunks, created_at) VALUES (?,?,?,?,?,'pending',?,?)")
    .bind(id, c.get('user').id, String(name).slice(0, 250), String(mime || 'application/octet-stream').slice(0, 120), n, chunks, now())
    .run()
  return c.json({ id, chunk: UP_CHUNK, chunks })
})
app.put('/uploads/:id/:idx', async (c) => {
  const id = c.req.param('id')
  const idx = Number(c.req.param('idx'))
  const f = await c.env.DB.prepare('SELECT user_id, storage, chunks FROM files WHERE id = ?').bind(id).first<{ user_id: number; storage: string; chunks: number }>()
  if (!f || f.user_id !== c.get('user').id) return bad(c as C, 'Загрузка не найдена', 404)
  if (f.storage !== 'pending') return bad(c as C, 'Файл уже загружен', 409)
  if (!Number.isInteger(idx) || idx < 0 || idx >= f.chunks) return bad(c as C, 'Неверный номер части')
  const buf = await c.req.arrayBuffer()
  if (buf.byteLength > UP_CHUNK) return bad(c as C, 'Слишком большая часть')
  await c.env.DB.prepare('INSERT OR REPLACE INTO file_chunks (file_id, idx, data) VALUES (?,?,?)').bind(id, idx, buf).run()
  return c.json({ ok: true })
})
app.post('/uploads/:id/done', async (c) => {
  const id = c.req.param('id')
  const f = await c.env.DB.prepare('SELECT user_id, storage, chunks FROM files WHERE id = ?').bind(id).first<{ user_id: number; storage: string; chunks: number }>()
  if (!f || f.user_id !== c.get('user').id) return bad(c as C, 'Загрузка не найдена', 404)
  const got = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM file_chunks WHERE file_id = ?').bind(id).first<{ n: number }>()
  if ((got?.n || 0) !== f.chunks) return bad(c as C, `Дошли не все части файла (${got?.n || 0} из ${f.chunks}). Попробуйте ещё раз.`)
  await c.env.DB.prepare("UPDATE files SET storage = 'd1' WHERE id = ?").bind(id).run()
  return c.json({ ok: true })
})

// multipart: file + meta (JSON: title, folder_id, slides) — или meta.file_id уже загруженного частями файла
app.post('/films', async (c) => {
  const form = await c.req.formData()
  const meta = JSON.parse(String(form.get('meta') || '{}'))
  const file = form.get('file') as unknown as File | null
  const uid = c.get('user').id
  const t = now()
  let fileId: string | null = null
  let fileName = file && typeof file !== 'string' ? file.name : ''
  if (meta.file_id) {
    const f = await c.env.DB.prepare('SELECT id, name, storage FROM files WHERE id = ? AND user_id = ?').bind(String(meta.file_id), uid).first<{ id: string; name: string; storage: string }>()
    if (!f || f.storage === 'pending') return bad(c as C, 'Файл не загружен до конца')
    fileId = f.id
    fileName = f.name
  } else if (file && typeof file !== 'string') {
    if (file.size > 90 * 1024 * 1024) return bad(c as C, 'Файл больше 90 МБ')
    fileId = crypto.randomUUID()
    const buf = await file.arrayBuffer()
    const s = await putFile(c.env, fileId, buf)
    await c.env.DB.prepare('INSERT INTO files (id, user_id, name, mime, size, storage, chunks, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(fileId, uid, file.name, file.type || 'application/octet-stream', buf.byteLength, s.storage, s.chunks, t)
      .run()
  }
  const slides = Array.isArray(meta.slides) ? meta.slides.map((s: any) => String(s ?? '').slice(0, 5000)) : []
  const title = String(meta.title || fileName || 'Материал').trim().slice(0, 200)
  const kind = ['ppt', 'file', 'link'].includes(meta.kind) ? meta.kind : 'ppt'
  let url = ''
  if (kind === 'link') {
    url = String(meta.url || '').trim()
    if (!/^https:\/\//i.test(url)) return bad(c as C, 'Ссылка должна начинаться с https://')
  }
  const r = await c.env.DB.prepare(
    'INSERT INTO films (user_id, lang, folder_id, title, file_id, file_name, slides, pair_offset, kind, url, search, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
  )
    .bind(uid, c.get('lang'), meta.folder_id ? Number(meta.folder_id) : null, title, fileId, fileName, JSON.stringify(slides), Number(meta.pair_offset ?? 2), kind, url, norm(title, fileName, ...slides), t, t)
    .first<{ id: number }>()
  return c.json({ id: r!.id })
})

app.patch('/films/:id', async (c) => {
  const b = await c.req.json<any>()
  const id = Number(c.req.param('id'))
  const uid = c.get('user').id
  const f = await c.env.DB.prepare('SELECT * FROM films WHERE id = ? AND user_id = ?').bind(id, uid).first<any>()
  if (!f) return bad(c as C, 'Презентация не найдена', 404)
  const title = b.title !== undefined ? String(b.title).trim() || f.title : f.title
  const slides = Array.isArray(b.slides) ? b.slides.map((s: any) => String(s ?? '')) : JSON.parse(f.slides)
  const folder = b.folder_id !== undefined ? (b.folder_id ? Number(b.folder_id) : null) : f.folder_id
  const off = b.pair_offset !== undefined ? Number(b.pair_offset) : f.pair_offset
  const pinned = b.pinned !== undefined ? (b.pinned ? 1 : 0) : f.pinned || 0
  await c.env.DB.prepare('UPDATE films SET title=?, slides=?, folder_id=?, pair_offset=?, pinned=?, search=?, updated_at=? WHERE id=?')
    .bind(title, JSON.stringify(slides), folder, off, pinned, norm(title, f.file_name || '', ...slides), now(), id)
    .run()
  return c.json({ ok: true })
})

app.delete('/films/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const uid = c.get('user').id
  const f = await c.env.DB.prepare('SELECT file_id FROM films WHERE id = ? AND user_id = ?').bind(id, uid).first<{ file_id: string | null }>()
  if (!f) return bad(c as C, 'Презентация не найдена', 404)
  if (f.file_id) await deleteFile(c.env, f.file_id)
  await c.env.DB.prepare('DELETE FROM films WHERE id = ?').bind(id).run()
  return c.json({ ok: true })
})

async function sendFile(c: C, id: string, checkOwner = true) {
  const row = await c.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(id).first<any>()
  if (!row) return bad(c, 'Файл не найден', 404)
  if (checkOwner) {
    const u = c.get('user')
    if (row.user_id !== u.id && !u.is_admin) return bad(c, 'Нет доступа', 403)
  }
  const body = await getFile(c.env, row)
  if (!body) return bad(c, 'Содержимое файла не найдено', 404)
  // Встроенный показ только для безопасных типов (PDF, аудио, видео, картинки, простой текст)
  const safeInline = /^(application\/pdf|audio\/|video\/|image\/(png|jpe?g|gif|webp|avif)|text\/plain)/i.test(row.mime || '')
  const inline = c.req.query('inline') === '1' && safeInline
  const headers: Record<string, string> = {
    'content-type': row.mime || 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
    'cache-control': 'private, max-age=3600',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
  }
  // Частичная отдача (Range) — нужна Safari на iPhone, чтобы проигрывать аудио и видео
  const range = c.req.header('range')
  if (range) {
    const buf = body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer()
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    const total = buf.byteLength
    let start = m && m[1] ? Number(m[1]) : 0
    let end = m && m[2] ? Number(m[2]) : total - 1
    if (m && !m[1] && m[2]) (start = Math.max(0, total - Number(m[2])), (end = total - 1))
    if (start >= total || end < start) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${total}` } })
    end = Math.min(end, total - 1)
    return new Response(buf.slice(start, end + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': String(end - start + 1) } })
  }
  return new Response(body, { headers })
}

app.get('/files/:id', (c) => sendFile(c as C, c.req.param('id')))

// Озвучка естественным голосом (Google, британский или американский вариант).
// Идёт через наш сервер, чтобы браузер не зависел от системных «роботных» голосов; ответы кэшируются.
app.get('/tts', async (c) => {
  const q = (c.req.query('q') || '').trim().slice(0, 200)
  const ql = c.req.query('lang')
  const lang = ql === 'de' ? 'de-DE' : ql === 'us' ? 'en-US' : 'en-GB'
  if (!q) return c.text('empty', 400)
  const src = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${lang}&q=${encodeURIComponent(q)}`
  const cache = (caches as any).default as Cache
  const ck = new Request(src)
  let res = await cache.match(ck)
  if (!res) {
    const r = await fetch(src, { headers: { 'user-agent': 'Mozilla/5.0' } })
    const ct = r.headers.get('content-type') || ''
    if (!r.ok || !ct.startsWith('audio/')) return c.text('tts unavailable', 502)
    res = new Response(await r.arrayBuffer(), { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=2592000' } })
    c.executionCtx.waitUntil(cache.put(ck, res.clone()))
  }
  return new Response(res.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=86400' } })
})

// ---------------- поиск ----------------
app.get('/search', async (c) => {
  const q = norm(c.req.query('q') || '').trim()
  if (q.length < 1) return c.json({ results: [] })
  const uid = c.get('user').id
  const like = '%' + q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'
  const L = 30
  const lg = c.get('lang')
  const [words, sets, cards, rules, films, folders] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, word, translation, transcription_uk, pos, level FROM words WHERE user_id = ? AND lang = ? AND search LIKE ? ESCAPE '\\' ORDER BY (lower(word) = ?) DESC, length(word) LIMIT ${L}`).bind(uid, lg, like, q),
    c.env.DB.prepare(`SELECT id, title, description FROM sets WHERE user_id = ? AND lang = ? AND lower(title) LIKE ? ESCAPE '\\' LIMIT ${L}`).bind(uid, lg, like),
    c.env.DB.prepare(
      `SELECT k.id, k.set_id, k.term, k.definition, s.title AS set_title FROM cards k JOIN sets s ON s.id = k.set_id WHERE k.user_id = ? AND s.lang = ? AND (lower(k.term) LIKE ? ESCAPE '\\' OR lower(k.definition) LIKE ? ESCAPE '\\') LIMIT ${L}`,
    ).bind(uid, lg, like, like),
    c.env.DB.prepare(`SELECT id, title, folder_id, search FROM rules WHERE user_id = ? AND lang = ? AND search LIKE ? ESCAPE '\\' LIMIT ${L}`).bind(uid, lg, like),
    c.env.DB.prepare(`SELECT id, title, folder_id, search FROM films WHERE user_id = ? AND lang = ? AND search LIKE ? ESCAPE '\\' LIMIT ${L}`).bind(uid, lg, like),
    c.env.DB.prepare(`SELECT id, name, kind FROM folders WHERE user_id = ? AND lang = ? AND lower(name) LIKE ? ESCAPE '\\' LIMIT ${L}`).bind(uid, lg, like),
  ])
  const snippet = (s: string) => {
    const i = s.indexOf(q)
    if (i < 0) return s.slice(0, 120)
    const start = Math.max(0, i - 50)
    return (start > 0 ? '…' : '') + s.slice(start, i + q.length + 70) + '…'
  }
  return c.json({
    words: words.results,
    sets: sets.results,
    cards: cards.results,
    rules: (rules.results as any[]).map((r) => ({ id: r.id, title: r.title, folder_id: r.folder_id, snippet: snippet(r.search) })),
    films: (films.results as any[]).map((r) => ({ id: r.id, title: r.title, folder_id: r.folder_id, snippet: snippet(r.search) })),
    folders: folders.results,
  })
})

app.all('*', (c) => bad(c as C, 'Не найдено', 404))

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await runBackup(env, 'auto')
        await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()).run()
        // недогруженные файлы старше суток
        const stale = await env.DB.prepare("SELECT id FROM files WHERE storage = 'pending' AND created_at < ?").bind(now() - 86400000).all<{ id: string }>()
        for (const f of stale.results) await deleteFile(env, f.id)
      })(),
    )
  },
} satisfies ExportedHandler<Env>
