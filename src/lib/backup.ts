import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { api } from './api'
// @ts-ignore — общий JS-модуль
import { buildReadable } from '../../shared/readable.mjs'

type Progress = (msg: string) => void

function saveBlob(data: Uint8Array | string, name: string, type: string) {
  const blob = new Blob([data as BlobPart], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

/** Скачать ZIP: понятные файлы (CSV, HTML, оригиналы PPT) + data.json для восстановления */
export async function downloadZip(scope: 'me' | 'full', onProgress: Progress = () => {}) {
  onProgress('Собираю данные…')
  const data = await api(scope === 'me' ? '/export/me' : '/admin/export')
  const { texts, files } = buildReadable(data, { perUserFolder: scope === 'full' }) as { texts: Record<string, string>; files: { path: string; id: string }[] }
  const entries: Record<string, Uint8Array> = {}
  for (const [p, s] of Object.entries(texts)) entries[p] = strToU8(s)
  entries['data.json'] = strToU8(JSON.stringify(data, null, 1))
  let i = 0
  for (const f of files) {
    i++
    onProgress(`Скачиваю файлы презентаций: ${i} из ${files.length}`)
    const res = await fetch('/api/files/' + f.id, { credentials: 'same-origin' })
    if (!res.ok) continue
    const bytes = new Uint8Array(await res.arrayBuffer())
    entries[f.path] = bytes
    entries[`_для восстановления/files/${f.id}`] = bytes
  }
  onProgress('Упаковываю архив…')
  const zip = zipSync(entries, { level: 6 })
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')
  saveBlob(zip, `slovarik-${scope === 'me' ? 'moi-dannye' : 'polnaya-kopiya'}-${stamp}.zip`, 'application/zip')
  onProgress('')
}

export async function downloadJson(path: string, name: string) {
  const res = await fetch('/api' + path, { credentials: 'same-origin' })
  if (!res.ok) throw new Error('Не удалось скачать копию')
  saveBlob(new Uint8Array(await res.arrayBuffer()), name, 'application/json')
}

/** Восстановление из ZIP (полная копия) или JSON. Полностью заменяет данные сайта. */
export async function restoreFrom(file: File, onProgress: Progress = () => {}) {
  const buf = new Uint8Array(await file.arrayBuffer())
  let data: any
  let fileBytes: Record<string, Uint8Array> = {}
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    const raw = unzipSync(buf)
    // архиваторы без флага UTF-8 портят русские имена файлов — восстанавливаем их
    const z: Record<string, Uint8Array> = {}
    for (const [k, v] of Object.entries(raw)) {
      z[k] = v
      if (/[\u0080-\u00ff]/.test(k) && !/[^\u0000-\u00ff]/.test(k)) {
        try {
          z[new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(k, (ch) => ch.charCodeAt(0)))] = v
        } catch {
          /* не UTF-8 */
        }
      }
    }
    const dj = Object.keys(z).find((k) => k === 'data.json' || k.endsWith('/data.json'))
    if (!dj) throw new Error('В архиве нет data.json')
    data = JSON.parse(strFromU8(z[dj]))
    for (const [k, v] of Object.entries(z)) {
      const m = /files\/([0-9a-f-]{36})$/.exec(k)
      if (m) fileBytes[m[1]] = v
    }
    // копия из GitHub: файлы лежат по понятным путям, а files-index.json связывает id → путь
    const idx = Object.keys(z).find((k) => k.endsWith('files-index.json'))
    if (idx) {
      const prefix = idx.slice(0, idx.length - 'files-index.json'.length)
      const map: Record<string, string> = JSON.parse(strFromU8(z[idx]))
      for (const [id, p] of Object.entries(map)) if (z[prefix + p] && !fileBytes[id]) fileBytes[id] = z[prefix + p]
    }
  } else {
    data = JSON.parse(new TextDecoder().decode(buf))
  }
  if (data?.app !== 'english-vocab' || !data.tables) throw new Error('Это не резервная копия сайта')
  if (data.scope !== 'full') throw new Error('Для восстановления нужна полная копия (из админки), а не личная')

  onProgress('Очищаю текущие данные…')
  await api('/admin/restore/begin', { body: {} })
  const order = ['users', 'settings', 'folders', 'files', 'words', 'sets', 'cards', 'rules', 'films']
  for (const table of order) {
    const rows: any[] = data.tables[table] || []
    let batch: any[] = []
    let size = 0
    let done = 0
    const flush = async () => {
      if (!batch.length) return
      await api('/admin/restore/rows', { body: { table, rows: batch } })
      done += batch.length
      onProgress(`Восстанавливаю «${table}»: ${done} из ${rows.length}`)
      batch = []
      size = 0
    }
    for (const r of rows) {
      const s = JSON.stringify(r).length
      if (batch.length >= 200 || size + s > 400_000) await flush()
      batch.push(r)
      size += s
    }
    await flush()
  }
  await api('/admin/restore/finish', { body: { userIds: (data.tables.users || []).map((u: any) => u.id) } })
  onProgress('Проверяю файлы презентаций…')
  const { missing } = await api<{ missing: { id: string; name: string }[] }>('/admin/restore/missing-files')
  let restored = 0
  const notFound: string[] = []
  for (const f of missing) {
    const bytes = fileBytes[f.id]
    if (!bytes) {
      notFound.push(f.name)
      continue
    }
    onProgress(`Загружаю файлы: ${++restored} из ${missing.length}`)
    await api('/admin/restore/file/' + f.id, { method: 'PUT', raw: bytes as BodyInit })
  }
  onProgress('')
  return { notFound }
}
