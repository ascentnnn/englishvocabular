// Материалы раздела «Фильмы»: типы файлов, просмотр, экспорт в ZIP
import { zipSync, strToU8 } from 'fflate'
import type { FilmMeta, Folder } from './api'
import { folderPathName } from '../components/FolderTree'

export const PPT_RE = /\.(pptx?|ppsx?|pot|potx)$/i
export const JUNK_RE = /^(\.|~\$)|^(thumbs\.db|desktop\.ini)$/i

export type ViewKind = 'ppt' | 'pdf' | 'audio' | 'video' | 'image' | 'text' | 'link' | 'doc' | 'other'

export function viewKind(f: Pick<FilmMeta, 'kind' | 'file_name' | 'mime'>): ViewKind {
  if (f.kind === 'link') return 'link'
  if (f.kind === 'ppt') return 'ppt'
  const n = (f.file_name || '').toLowerCase()
  const m = (f.mime || '').toLowerCase()
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  if (m.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|oga|opus|aac|flac|amr|3gp)$/.test(n)) return 'audio'
  if (m.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/.test(n)) return 'video'
  if (/^image\/(png|jpe?g|gif|webp|avif)/.test(m) || /\.(png|jpe?g|gif|webp|avif|heic)$/.test(n)) return 'image'
  if (m === 'text/plain' || /\.(txt|srt|vtt|md)$/.test(n)) return 'text'
  if (/\.(docx?|odt|rtf|xlsx?|ods|csv|pages|key|numbers)$/.test(n)) return 'doc'
  return 'other'
}

export const KIND_LABEL: Record<ViewKind, string> = {
  ppt: 'PPT', pdf: 'PDF', audio: 'Аудио', video: 'Видео', image: 'Фото', text: 'Текст', link: 'Ссылка', doc: 'Док', other: 'Файл',
}

/** Ссылку Google Docs / Sheets / Slides / Drive превращаем в адрес для встроенного просмотра */
export function embedUrl(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.hostname === 'docs.google.com') {
      const m = u.pathname.match(/^\/(document|spreadsheets|presentation|forms)\/d\/([^/]+)/)
      if (m) return `https://docs.google.com/${m[1]}/d/${m[2]}/${m[1] === 'forms' ? 'viewform?embedded=true' : 'preview'}`
    }
    if (u.hostname === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([^/]+)/) || (u.searchParams.get('id') ? [null, u.searchParams.get('id')] : null)
      if (m) return `https://drive.google.com/file/d/${m[1]}/preview`
    }
    if (/youtube\.com|youtu\.be/.test(u.hostname)) {
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v')
      if (id) return `https://www.youtube-nocookie.com/embed/${id}`
    }
  } catch {
    /* не ссылка */
  }
  return null
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'без названия'

/** ZIP со всеми материалами (с папками). Ссылки — ярлыки .url, у презентаций — ещё и текст слайдов. */
export async function exportFilmsZip(items: FilmMeta[], folders: Folder[], onProgress: (s: string) => void, name = 'Фильмы') {
  const entries: Record<string, Uint8Array> = {}
  const used = new Set<string>()
  const put = (path: string, data: Uint8Array) => {
    let p = path
    let k = 2
    while (used.has(p)) p = path.replace(/(\.[^./]+)?$/, ` (${k++})$1`)
    used.add(p)
    entries[p] = data
  }
  for (let i = 0; i < items.length; i++) {
    const f = items[i]
    onProgress(`Собираю архив: ${i + 1} из ${items.length}`)
    const dir = f.folder_id ? folderPathName(folders, f.folder_id).split(' / ').map(safe).join('/') + '/' : ''
    if (f.kind === 'link') {
      put(`${dir}${safe(f.title)}.url`, strToU8(`[InternetShortcut]\r\nURL=${f.url}\r\n`))
      continue
    }
    if (f.file_id) {
      const r = await fetch('/api/files/' + f.file_id, { credentials: 'same-origin' })
      if (r.ok) put(dir + safe(f.file_name || f.title), new Uint8Array(await r.arrayBuffer()))
    }
    if (f.kind === 'ppt' && f.slide_count) {
      const full = await fetch('/api/films/' + f.id, { credentials: 'same-origin' }).then((r) => r.json() as Promise<any>)
      const slides: string[] = full?.film?.slides || []
      put(`${dir}${safe(f.title)} — текст слайдов.txt`, strToU8(slides.map((s, k) => `Слайд ${k + 1}: ${s.replace(/\n/g, ' / ')}`).join('\r\n')))
    }
  }
  onProgress('Сжимаю…')
  const zip = zipSync(entries, { level: 6 })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }))
  a.download = `${safe(name)}.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  onProgress('')
}
