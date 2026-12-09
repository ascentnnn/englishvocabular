// Забирает полную копию данных и все файлы презентаций с сайта и раскладывает их в папку.
// Запускается GitHub Actions каждую ночь (см. .github/workflows/backup.yml), можно и вручную:
//   SITE_URL=https://ваш-сайт BACKUP_API_TOKEN=... node scripts/pull-backup.mjs ./backup-folder
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { buildReadable } from '../shared/readable.mjs'

const SITE = (process.env.SITE_URL || '').replace(/\/$/, '')
const TOKEN = process.env.BACKUP_API_TOKEN || ''
const OUT = process.argv[2] || './backup'
if (!SITE || !TOKEN) {
  console.error('Нужны переменные SITE_URL и BACKUP_API_TOKEN')
  process.exit(1)
}
const headers = { authorization: 'Bearer ' + TOKEN }

const res = await fetch(SITE + '/api/backup/export', { headers })
if (!res.ok) {
  console.error('Сайт ответил', res.status, await res.text())
  process.exit(1)
}
const data = await res.json()
const latest = join(OUT, 'latest')
const put = (p, content) => {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
}

// файлы не меняются после загрузки — берём уже скачанные из прошлой копии
const old = new Map()
try {
  const oldIndex = JSON.parse(readFileSync(join(latest, 'files-index.json'), 'utf8'))
  for (const [id, p] of Object.entries(oldIndex)) if (existsSync(join(latest, p))) old.set(id, readFileSync(join(latest, p)))
} catch {}

rmSync(latest, { recursive: true, force: true })
const { texts, files } = buildReadable(data, { perUserFolder: true })
for (const [p, s] of Object.entries(texts)) put(join(latest, p), s)
put(join(latest, 'data.json'), JSON.stringify(data, null, 1))

const index = {}
let downloaded = 0
for (const f of files) {
  let bytes = old.get(f.id)
  if (!bytes) {
    const r = await fetch(SITE + '/api/backup/file/' + f.id, { headers })
    if (!r.ok) {
      console.warn('Не удалось скачать файл', f.path, r.status)
      continue
    }
    bytes = Buffer.from(await r.arrayBuffer())
    downloaded++
  }
  put(join(latest, f.path), bytes)
  index[f.id] = f.path
}
put(join(latest, 'files-index.json'), JSON.stringify(index, null, 1))
const t = data.tables
console.log(`Готово: ${t.users.length} польз., ${t.words.length} слов, ${t.cards.length} карточек, ${t.rules.length} правил, ${t.films.length} презентаций; новых файлов скачано: ${downloaded}`)
