import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, fmtDate, plural, type Film, type FilmMeta, type Folder } from '../lib/api'
import { extractSlides, hasCyr, makePairs } from '../lib/ppt'
import { FolderTree, descendants, folderPathName } from '../components/FolderTree'
import { HoverText, useWords } from '../components/hover'
import { Empty, Icon, Modal, useAsync, useToast } from '../components/ui'
import { speak, lookup, isEnglish } from '../lib/dict'
import { langAdj } from '../lib/lang'
import { emptyWord, fromLookup, saveWordsChunked } from './Dictionary'
import { DocPreview, canPreviewDoc } from '../components/DocPreview'
import { PPT_RE, JUNK_RE, viewKind, KIND_LABEL, embedUrl, exportFilmsZip } from '../lib/materials'


type UploadItem = { file: File; dirs: string[] }

/** Загружает файл частями по 512 КБ (по 3 одновременно) и возвращает id файла на сервере. */
async function uploadInParts(file: File, onPct: (p: number) => void): Promise<string> {
  const s = await api<{ id: string; chunk: number; chunks: number }>('/uploads', { body: { name: file.name, mime: file.type || mimeByName(file.name), size: file.size } })
  let done = 0
  let next = 0
  const worker = async () => {
    while (next < s.chunks) {
      const idx = next++
      const part = file.slice(idx * s.chunk, (idx + 1) * s.chunk)
      for (let attempt = 0; ; attempt++) {
        try {
          await api(`/uploads/${s.id}/${idx}`, { method: 'PUT', raw: part })
          break
        } catch (e) {
          if (attempt >= 2) throw e
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
        }
      }
      onPct(Math.round((++done / s.chunks) * 100))
    }
  }
  await Promise.all([worker(), worker(), worker()])
  await api(`/uploads/${s.id}/done`, { body: {} })
  return s.id
}

function mimeByName(n: string) {
  const ext = (n.split('.').pop() || '').toLowerCase()
  const m: Record<string, string> = { pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', txt: 'text/plain', srt: 'text/plain', vtt: 'text/plain', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }
  return m[ext] || 'application/octet-stream'
}

async function entriesFromDrop(dt: DataTransfer): Promise<UploadItem[]> {
  const out: UploadItem[] = []
  const walk = async (entry: any, dirs: string[]): Promise<void> => {
    if (entry.isFile) {
      const file: File = await new Promise((res, rej) => entry.file(res, rej))
      out.push({ file, dirs })
    } else if (entry.isDirectory) {
      const reader = entry.createReader()
      let batch: any[] = []
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej))
        for (const e of batch) await walk(e, [...dirs, entry.name])
      } while (batch.length)
    }
  }
  const items = Array.from(dt.items)
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean)
  if (!items.length) return Array.from(dt.files).map((file) => ({ file, dirs: [] }))
  for (const e of items) await walk(e, [])
  return out
}

export function FilmsPage() {
  const [params, setParams] = useSearchParams()
  const toast = useToast()
  const folders = useAsync(() => api<{ folders: Folder[] }>('/folders?kind=films'), [])
  const films = useAsync(() => api<{ films: FilmMeta[] }>('/films'), [])
  const selParam = params.get('folder')
  const sel = selParam === null ? null : Number(selParam)
  const [q, setQ] = useState('')
  const [progress, setProgress] = useState('')
  const [over, setOver] = useState(false)
  const fileInp = useRef<HTMLInputElement>(null)
  const dirInp = useRef<HTMLInputElement>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [moveOpen, setMoveOpen] = useState(false)
  const [confirmDel, setConfirmDel] = useState<number[] | null>(null)
  const [preview, setPreview] = useState<FilmMeta | null>(null)

  const fl = folders.data?.folders || []
  const all = films.data?.films || []
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of all) c[r.folder_id ?? 'none'] = (c[r.folder_id ?? 'none'] || 0) + 1
    return c
  }, [all])
  const list = useMemo(() => {
    const ids = sel && sel > 0 ? descendants(fl, sel) : null
    return all
      .filter((r) => (sel === null ? true : sel === 0 ? !r.folder_id : ids!.has(r.folder_id || -1)))
      .filter((r) => !q || r.title.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => (b.pinned || 0) - (a.pinned || 0))
  }, [all, fl, sel, q])

  const upload = async (items: UploadItem[]) => {
    const ppts = items.filter((i) => !JUNK_RE.test(i.file.name))
    if (!ppts.length) return toast('Не нашёл файлов для загрузки', true)
    const big = ppts.filter((i) => i.file.size > 90 * 1024 * 1024)
    if (big.length) toast(`Пропущу файлы больше 90 МБ: ${big.map((b) => b.file.name).join(', ')}`, true)
    const base = sel && sel > 0 ? sel : null
    const cache = new Map<string, number | null>()
    const folderFor = async (dirs: string[]): Promise<number | null> => {
      let parent = base
      let key = ''
      for (const d of dirs) {
        key += '/' + d
        if (!cache.has(key)) {
          const r = await api<{ folder: Folder }>('/folders', { body: { kind: 'films', name: d, parent_id: parent, reuse: true } })
          cache.set(key, r.folder.id)
        }
        parent = cache.get(key)!
      }
      return parent
    }
    let ok = 0
    const failed: string[] = []
    for (let i = 0; i < ppts.length; i++) {
      const { file, dirs } = ppts[i]
      setProgress(`Загружаю ${i + 1} из ${ppts.length}: ${file.name}`)
      try {
        if (file.size > 90 * 1024 * 1024) {
          failed.push(`${file.name}: больше 90 МБ`)
          continue
        }
        const isPpt = PPT_RE.test(file.name)
        let slides: string[] = []
        if (isPpt) {
          try {
            slides = await extractSlides(file)
          } catch {
            /* текст не прочитался — сохраним файл всё равно */
          }
        }
        const folder_id = await folderFor(dirs)
        const file_id = await uploadInParts(file, (pct) => setProgress(`Загружаю ${i + 1} из ${ppts.length}: ${file.name}, ${pct}%`))
        const form = new FormData()
        form.append('meta', JSON.stringify({ title: file.name.replace(/\.[^.]+$/, ''), folder_id, slides, pair_offset: 2, kind: isPpt ? 'ppt' : 'file', file_id }))
        await api('/films', { form })
        ok++
      } catch (e: any) {
        failed.push(`${file.name}: ${e.message}`)
      }
    }
    setProgress('')
    folders.reload()
    films.reload()
    if (failed.length) toast(`Загружено ${plural(ok, 'файл', 'файла', 'файлов')}. Не загрузились: ${failed.join('; ')}`, true)
    else toast(`Загружено ${plural(ok, 'файл', 'файла', 'файлов')}`)
  }

  const exportZip = async () => {
    try {
      await exportFilmsZip(list, fl, setProgress, sel && sel > 0 ? folderPathName(fl, sel) : 'Файлы')
      toast('Архив скачан')
    } catch (e: any) {
      setProgress('')
      toast(e.message, true)
    }
  }

  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  const pickedList = all.filter((f) => picked.has(f.id))
  const setPin = async (ids: number[], pinned: boolean) => {
    films.setData({ films: all.map((f) => (ids.includes(f.id) ? { ...f, pinned: pinned ? 1 : 0 } : f)) })
    try {
      for (const id of ids) await api('/films/' + id, { method: 'PATCH', body: { pinned } })
      toast(pinned ? (ids.length > 1 ? 'Закреплены сверху' : 'Закреплено сверху') : 'Откреплено')
    } catch (e: any) {
      toast(e.message, true)
    }
    films.reload()
  }
  const removeMany = async (ids: number[]) => {
    setConfirmDel(null)
    let n = 0
    for (const id of ids) {
      setProgress(`Удаляю ${++n} из ${ids.length}…`)
      await api('/films/' + id, { method: 'DELETE' }).catch((e) => toast(e.message, true))
    }
    setProgress('')
    setPicked(new Set())
    films.reload()
    toast(`Удалено: ${plural(ids.length, 'файл', 'файла', 'файлов')}`)
  }
  const moveMany = async (folder: number | null) => {
    setMoveOpen(false)
    for (const f of pickedList) await api('/films/' + f.id, { method: 'PATCH', body: { folder_id: folder } })
    setPicked(new Set())
    films.reload()
    toast('Перемещено')
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal-bg') && setPicked(new Set())
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  const move = async (id: number, folder: number | null) => {
    await api('/films/' + id, { method: 'PATCH', body: { folder_id: folder } })
    films.reload()
    toast('Перемещено')
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Файлы</h1>
        <span className="muted">{sel && sel > 0 ? folderPathName(fl, sel) : ''}</span>
        <span className="grow" />
        <button className="btn" onClick={() => exportZip()} disabled={!!progress || !list.length}>
          <Icon name="download" /> Экспорт в ZIP
        </button>
        <button className="btn" onClick={() => setLinkOpen(true)} disabled={!!progress}>
          <Icon name="link" /> Ссылка
        </button>
        <button className="btn" onClick={() => fileInp.current?.click()} disabled={!!progress}>
          <Icon name="upload" /> Файлы
        </button>
        <button className="btn primary" onClick={() => dirInp.current?.click()} disabled={!!progress}>
          <Icon name="folderPlus" /> Загрузить папку
        </button>
        <input ref={fileInp} type="file" multiple hidden onChange={(e) => (upload(Array.from(e.target.files || []).map((file) => ({ file, dirs: [] }))), (e.target.value = ''))} />
        <input
          ref={dirInp}
          type="file"
          hidden
          // @ts-expect-error нестандартный атрибут
          webkitdirectory=""
          directory=""
          onChange={(e) => {
            const files = Array.from(e.target.files || [])
            upload(files.map((file) => ({ file, dirs: ((file as any).webkitRelativePath || '').split('/').slice(0, -1) })))
            e.target.value = ''
          }}
        />
      </div>
      {linkOpen && <AddLink folder={sel && sel > 0 ? sel : null} onClose={() => setLinkOpen(false)} onDone={() => (setLinkOpen(false), films.reload())} />}
      <div className="two-col">
        <FolderTree
          kind="films"
          folders={fl}
          counts={counts}
          total={all.length}
          sel={sel}
          onSelect={(id) => setParams(id === null ? {} : { folder: String(id) })}
          onChanged={() => (folders.reload(), films.reload())}
          onDropItem={move}
        />
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) (e.preventDefault(), setOver(true))
          }}
          onDragLeave={() => setOver(false)}
          onDrop={async (e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setOver(false)
            upload(await entriesFromDrop(e.dataTransfer))
          }}
        >
          <div className={'drop-zone' + (over ? ' over' : '')} style={{ marginBottom: 14 }}>
            {progress ? (
              <b>{progress}</b>
            ) : (
              <>
                Перетащите сюда файлы или целую папку: презентации, PDF, документы, аудио и видео. Вложенные папки сохранятся.{' '}
                {sel && sel > 0 ? <>Загрузится в «{folderPathName(fl, sel)}».</> : null}
              </>
            )}
          </div>
          {all.length > 8 && <input className="input sm" style={{ width: '100%', marginBottom: 10 }} placeholder="Найти материал…" value={q} onChange={(e) => setQ(e.target.value)} />}
          <div className="panel">
            {films.loading ? (
              <div className="empty">Загрузка…</div>
            ) : list.length === 0 ? (
              <Empty title={all.length ? 'В этой папке пусто' : 'Материалов пока нет'} text="Загрузите файлы или целую папку: презентации можно будет листать и учить парами, PDF и документы открываются прямо на сайте, аудио проигрывается. Ссылки на Google Docs добавляются кнопкой «Ссылка»." />
            ) : (
              <div className="doc-list files">
                <div className="files-head">
                  <label className="files-all">
                    <input
                      type="checkbox"
                      className="cbx"
                      checked={list.length > 0 && list.every((f) => picked.has(f.id))}
                      onChange={(e) => setPicked(e.target.checked ? new Set(list.map((f) => f.id)) : new Set())}
                      aria-label="Выбрать все"
                    />
                    {picked.size ? `Выбрано ${picked.size}` : 'Выбрать все'}
                  </label>
                </div>
                {list.map((f) => (
                  <div key={f.id} className={'doc-item file-row' + (picked.has(f.id) ? ' picked' : '') + (f.pinned ? ' pinned' : '')} draggable onDragStart={(e) => e.dataTransfer.setData('text/item', String(f.id))}>
                    <input type="checkbox" className="cbx" checked={picked.has(f.id)} onChange={() => toggle(f.id)} aria-label={'Выбрать ' + f.title} />
                    <Link to={'/films/' + f.id} className="file-link">
                      <span className={'doc-badge film k-' + viewKind(f)}>{KIND_LABEL[viewKind(f)]}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <h4>{f.title}</h4>
                        <div className="row small muted" style={{ gap: 10 }}>
                          <span>{f.kind === 'ppt' ? plural(f.slide_count, 'слайд', 'слайда', 'слайдов') : f.kind === 'link' ? new URL(f.url).hostname.replace(/^www\./, '') : f.size ? fmtSize(f.size) : f.file_name}</span>
                          {f.folder_id && sel === null && <span>{folderPathName(fl, f.folder_id)}</span>}
                          <span>{fmtDate(f.created_at)}</span>
                        </div>
                      </div>
                    </Link>
                    <div className="file-acts">
                      {f.kind !== 'ppt' && (
                        <button className="icon-btn" onClick={() => setPreview(f)} aria-label="Предпросмотр" title="Предпросмотр">
                          <Icon name="eye" />
                        </button>
                      )}
                      <button className={'icon-btn' + (f.pinned ? ' on' : '')} onClick={() => setPin([f.id], !f.pinned)} aria-pressed={!!f.pinned} aria-label={f.pinned ? 'Открепить' : 'Закрепить сверху'} title={f.pinned ? 'Открепить' : 'Закрепить сверху'}>
                        <Icon name="pin" />
                      </button>
                      {f.file_id && (
                        <a className="icon-btn" href={'/api/files/' + f.file_id} aria-label="Скачать" title="Скачать">
                          <Icon name="download" />
                        </a>
                      )}
                      <button className="icon-btn danger" onClick={() => setConfirmDel([f.id])} aria-label="Удалить" title="Удалить">
                        <Icon name="trash" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {picked.size > 0 && (
        <div className="dock" role="toolbar" aria-label="Действия с выбранными файлами">
          <div className="dock-count">
            <b>{picked.size}</b> выбрано
          </div>
          <button className="dock-btn main" onClick={() => exportFilmsZip(pickedList, fl, setProgress, 'Файлы').then(() => toast('Архив скачан')).catch((e) => (setProgress(''), toast(e.message, true)))}>
            <Icon name="download" />
            <span>Скачать ZIP</span>
          </button>
          <button className="dock-btn" onClick={() => setPin(pickedList.map((f) => f.id), !pickedList.every((f) => f.pinned))}>
            <Icon name="pin" />
            <span>{pickedList.every((f) => f.pinned) ? 'Открепить' : 'Закрепить'}</span>
          </button>
          <button className="dock-btn" onClick={() => setMoveOpen(true)}>
            <Icon name="move" />
            <span>В папку</span>
          </button>
          <button className="dock-btn danger" onClick={() => setConfirmDel(pickedList.map((f) => f.id))}>
            <Icon name="trash" />
            <span>Удалить</span>
          </button>
          <button className="dock-x" onClick={() => setPicked(new Set())} aria-label="Снять выделение" title="Снять выделение (Esc)">
            <Icon name="x" />
          </button>
        </div>
      )}
      {preview && (
        <Modal title={preview.title} onClose={() => setPreview(null)} wide>
          <MaterialViewer film={preview as any} />
          <div className="row" style={{ marginTop: 14 }}>
            <Link className="btn" to={'/films/' + preview.id}>
              Открыть на всю страницу
            </Link>
            {preview.file_id && (
              <a className="btn ghost" href={'/api/files/' + preview.file_id}>
                <Icon name="download" /> Скачать
              </a>
            )}
          </div>
        </Modal>
      )}
      {moveOpen && (
        <Modal title={`Переместить ${plural(picked.size, 'файл', 'файла', 'файлов')}`} onClose={() => setMoveOpen(false)}>
          <div className="pick-sets">
            <button className="pick-set" onClick={() => moveMany(null)}>
              <span className="pick-ico"><Icon name="grid" /></span>
              <span><b>Без папки</b></span>
              <Icon name="right" />
            </button>
            {fl.map((d) => (
              <button key={d.id} className="pick-set" onClick={() => moveMany(d.id)}>
                <span className="pick-ico"><Icon name="folder" /></span>
                <span><b>{folderPathName(fl, d.id)}</b></span>
                <Icon name="right" />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {confirmDel && (
        <Modal
          title={confirmDel.length > 1 ? `Удалить ${plural(confirmDel.length, 'файл', 'файла', 'файлов')}?` : 'Удалить файл?'}
          onClose={() => setConfirmDel(null)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmDel(null)}>
                Оставить
              </button>
              <button className="btn primary danger-fill" onClick={() => removeMany(confirmDel)}>
                <Icon name="trash" /> Удалить
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            {confirmDel.length > 1 ? 'Файлы пропадут из раздела.' : `«${all.find((f) => f.id === confirmDel[0])?.title}» пропадёт из раздела.`} Вернуть их можно только из резервной копии.
          </p>
        </Modal>
      )}
    </div>
  )
}

type ViewMode = 'slides' | 'pairs' | 'list' | 'grid'

export function FilmViewPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()
  const { data, setData } = useAsync(() => api<{ film: Film }>('/films/' + id), [id])
  const folders = useAsync(() => api<{ folders: Folder[] }>('/folders?kind=films'), [])
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem('film-mode') as ViewMode) || 'pairs')
  const [i, setI] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [enFirst, setEnFirst] = useState(false)
  const [shuffled, setShuffled] = useState<number[] | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const { words, setWords } = useWords()
  useEffect(() => localStorage.setItem('film-mode', mode), [mode])

  const film = data?.film
  const slides = film?.slides || []
  const pairs = useMemo(() => (film ? makePairs(slides, film.pair_offset || 2) : []), [film, slides])
  const order = shuffled || pairs.map((_, k) => k)

  useEffect(() => {
    const q = params.get('q')?.toLowerCase()
    if (q && slides.length) {
      const s = slides.findIndex((t) => t.toLowerCase().includes(q))
      if (s >= 0) {
        setMode('slides')
        setI(s)
      }
    }
  }, [params, slides.length]) // eslint-disable-line

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || document.querySelector('.modal')) return
      const max = mode === 'slides' ? slides.length : pairs.length
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        if (mode === 'pairs' && !revealed) setRevealed(true)
        else (setI((x) => Math.min(max - 1, x + 1)), setRevealed(false))
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') (setI((x) => Math.max(0, x - 1)), setRevealed(false))
      else if (e.key === ' ') (e.preventDefault(), mode === 'pairs' ? (revealed ? (setI((x) => Math.min(max - 1, x + 1)), setRevealed(false)) : setRevealed(true)) : setI((x) => Math.min(max - 1, x + 1)))
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  if (!film) return <div className="page muted">Загрузка…</div>
  const fl = folders.data?.folders || []

  const patch = async (p: Partial<Film>) => {
    await api('/films/' + film.id, { method: 'PATCH', body: p })
    setData({ film: { ...film, ...p } })
  }
  const del = async () => {
    if (!confirm(`Удалить «${film.title}»${film.file_id ? ' вместе с файлом' : ''}?`)) return
    await api('/films/' + film.id, { method: 'DELETE' })
    nav('/films' + (film.folder_id ? '?folder=' + film.folder_id : ''))
  }
  const pairTexts = pairs
    .filter((p) => p.back >= 0)
    .map((p) => {
      const a = slides[p.front]
      const b = slides[p.back]
      const en = hasCyr(a) ? b : a
      const ru = hasCyr(a) ? a : b
      return { en: en.replace(/\n/g, ' '), ru: ru.replace(/\n/g, ' ') }
    })

  const makeSet = async () => {
    const r = await api<{ id: number }>('/sets', { body: { title: film.title, description: 'Из презентации', cards: pairTexts.map((p) => ({ term: p.en, definition: p.ru })) } })
    toast('Набор карточек создан')
    nav('/cards/' + r.id)
  }

  const toDictionary = async () => {
    const existing = new Set(words.map((w) => w.word.toLowerCase()))
    const fresh = pairTexts.filter((p) => isEnglish(p.en) && !existing.has(p.en.toLowerCase()))
    if (!fresh.length) return toast('Все фразы уже есть в словаре')
    if (!confirm(`Добавить в словарь ${plural(fresh.length, 'фразу', 'фразы', 'фраз')} с переводами из презентации? Транскрипция и определения подтянутся автоматически.`)) return
    const items = []
    for (let k = 0; k < fresh.length; k++) {
      setBusy(`Ищу транскрипции: ${k + 1} из ${fresh.length}`)
      const l = await lookup(fresh[k].en)
      items.push({ ...emptyWord(), ...fromLookup(l), word: fresh[k].en, translation: fresh[k].ru, tags: film.title })
    }
    setBusy('Сохраняю…')
    const saved = await saveWordsChunked(items)
    setWords((l) => [...saved, ...l])
    setBusy('')
    toast(`Добавлено в словарь: ${saved.length}. Тег «${film.title}».`)
  }

  const slideClass = (t: string) => (!t ? 'slide blank' : hasCyr(t) ? 'slide ru-s' : 'slide en-s')
  const cur = pairs[order[Math.min(i, order.length - 1)]]
  let qSlide = cur ? cur.front : 0
  let aSlide = cur ? cur.back : -1
  if (enFirst && cur && cur.back >= 0) [qSlide, aSlide] = [aSlide, qSlide]

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 6 }}>
        <Link to={film.folder_id ? '/films?folder=' + film.folder_id : '/films'} className="btn ghost sm">
          <Icon name="left" /> {film.folder_id ? folderPathName(fl, film.folder_id) : 'Все материалы'}
        </Link>
      </div>
      <div className="page-head">
        <h1>{film.title}</h1>
        <span className="muted">{film.kind === 'ppt' || !film.kind ? plural(slides.length, 'слайд', 'слайда', 'слайдов') : KIND_LABEL[viewKind(film)]}</span>
        <span className="grow" />
        {film.file_id && (
          <a className="btn" href={'/api/files/' + film.file_id}>
            <Icon name="download" /> {film.kind && film.kind !== 'ppt' ? 'Скачать' : 'Оригинал'}
          </a>
        )}
        <button className="btn" onClick={() => setEditOpen(true)}>
          <Icon name="edit" /> Настроить
        </button>
        <button className="btn ghost danger icon" onClick={del} aria-label="Удалить">
          <Icon name="trash" />
        </button>
      </div>

      {film.kind && film.kind !== 'ppt' ? (
        <MaterialViewer film={film} />
      ) : slides.length === 0 ? (
        <div className="panel">
          <Empty title="Текст слайдов не прочитался" text="Возможно, слайды сделаны картинками. Скачайте оригинал, чтобы открыть его в PowerPoint." />
        </div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 18 }}>
            <div className="seg">
              {(
                [
                  ['pairs', 'Учить парами'],
                  ['slides', 'Слайды по порядку'],
                  ['list', 'Списком'],
                  ['grid', 'Все слайды'],
                ] as [ViewMode, string][]
              ).map(([m, l]) => (
                <button key={m} className={mode === m ? 'on' : ''} onClick={() => (setMode(m), setI(0), setRevealed(false))}>
                  {l}
                </button>
              ))}
            </div>
            <span className="spacer" />
            {busy && <span className="muted small">{busy}</span>}
            <button className="btn sm" onClick={makeSet}>
              <Icon name="cards" /> Сделать карточки
            </button>
            <button className="btn sm" onClick={toDictionary} disabled={!!busy}>
              <Icon name="book" /> Фразы в словарь
            </button>
          </div>

          {mode === 'pairs' && cur && (
            <div className="slide-stage pairs">
              <div className="row small">
                <button className={'btn sm' + (enFirst ? ' marker' : '')} onClick={() => (setEnFirst(!enFirst), setRevealed(false))}>
                  <Icon name="rotate" /> {enFirst ? 'Сначала ' + langAdj() : 'Сначала русский'}
                </button>
                <button className={'btn sm' + (shuffled ? ' marker' : '')} onClick={() => (setShuffled(shuffled ? null : [...pairs.keys()].sort(() => Math.random() - 0.5)), setI(0), setRevealed(false))}>
                  <Icon name="shuffle" /> {shuffled ? 'Вперемешку' : 'По порядку'}
                </button>
                <span className="muted">
                  Пара {i + 1} из {pairs.length}
                </span>
              </div>
              <div className={slideClass(slides[qSlide])}>
                <HoverText text={slides[qSlide]} />
              </div>
              {aSlide >= 0 &&
                (revealed ? (
                  <div className={slideClass(slides[aSlide])} style={{ maxWidth: 860 }}>
                    <HoverText text={slides[aSlide]} />
                  </div>
                ) : (
                  <button className="slide hidden-ans" style={{ border: 'none' }} onClick={() => setRevealed(true)}>
                    Показать перевод (пробел)
                  </button>
                ))}
              <div className="flash-ctrl">
                <button className="btn icon" disabled={i === 0} onClick={() => (setI(i - 1), setRevealed(false))} aria-label="Назад">
                  <Icon name="left" />
                </button>
                {revealed && (
                  <button className="btn sm ghost" onClick={() => speak(hasCyr(slides[qSlide]) ? slides[aSlide] : slides[qSlide])}>
                    <Icon name="sound" /> Озвучить
                  </button>
                )}
                <button className="btn icon" disabled={i >= pairs.length - 1} onClick={() => (setI(i + 1), setRevealed(false))} aria-label="Вперёд">
                  <Icon name="right" />
                </button>
              </div>
              <p className="muted small">Пробел: показать перевод, ещё раз пробел: следующая пара. Стрелки листают.</p>
            </div>
          )}

          {mode === 'slides' && (
            <div className="slide-stage">
              <div className={slideClass(slides[i])}>
                <HoverText text={slides[i] || '(пустой слайд)'} />
              </div>
              <div className="flash-ctrl">
                <button className="btn icon" disabled={i === 0} onClick={() => setI(i - 1)} aria-label="Назад">
                  <Icon name="left" />
                </button>
                <span className="num">
                  {i + 1} / {slides.length}
                </span>
                <button className="btn icon" disabled={i >= slides.length - 1} onClick={() => setI(i + 1)} aria-label="Вперёд">
                  <Icon name="right" />
                </button>
              </div>
              <p className="muted small">Как в PowerPoint: стрелки или пробел листают слайды.</p>
            </div>
          )}

          {mode === 'list' && (
            <div className="panel">
              <div className="pairs-list">
                {pairTexts.map((p, k) => (
                  <PairRow key={k} en={p.en} ru={p.ru} />
                ))}
              </div>
            </div>
          )}

          {mode === 'grid' && (
            <div className="slide-grid">
              {slides.map((s, k) => (
                <div key={k} className={slideClass(s)} onClick={() => (setMode('slides'), setI(k))} title={'Слайд ' + (k + 1)}>
                  {s || k + 1}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {editOpen && (
        <FilmSettings
          film={film}
          folders={fl}
          onClose={() => setEditOpen(false)}
          onSave={async (p) => {
            await patch(p)
            setEditOpen(false)
            toast('Сохранено')
          }}
        />
      )}
    </div>
  )
}

function PairRow({ en, ru }: { en: string; ru: string }) {
  return (
    <>
      <div className="en" style={{ fontWeight: 600, fontSize: 17 }}>
        <HoverText text={en} />{' '}
        <button className="speak" onClick={() => speak(en)} aria-label="Произнести">
          <Icon name="sound" />
        </button>
      </div>
      <div>{ru}</div>
    </>
  )
}

function FilmSettings({ film, folders, onClose, onSave }: { film: Film; folders: Folder[]; onClose: () => void; onSave: (p: Partial<Film>) => void }) {
  const [title, setTitle] = useState(film.title)
  const [folder, setFolder] = useState<number | null>(film.folder_id)
  const [offset, setOffset] = useState(film.pair_offset || 2)
  const [text, setText] = useState(film.slides.map((s) => s.replace(/\n/g, ' / ')).join('\n'))
  const preview = makePairs(film.slides, offset).slice(0, 4)
  return (
    <Modal
      title="Настройки презентации"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={() => onSave({ title, folder_id: folder, pair_offset: offset, slides: text.split('\n').map((s) => s.replace(/ \/ /g, '\n')) })}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="grid2">
          <label className="field">
            Название
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            Папка
            <select className="select" value={folder ?? ''} onChange={(e) => setFolder(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Без папки</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {folderPathName(folders, f.id)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field">
          Где перевод слайда
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button className={offset === 2 ? 'on' : ''} onClick={() => setOffset(2)}>
              Через один слайд
            </button>
            <button className={offset === 1 ? 'on' : ''} onClick={() => setOffset(1)}>
              На следующем слайде
            </button>
          </div>
        </div>
        <div className="note">
          Первые пары: {preview.map((p, k) => <span key={k}>{k > 0 && ';  '}<b>{film.slides[p.front]?.replace(/\n/g, ' ')}</b> → {p.back >= 0 ? film.slides[p.back]?.replace(/\n/g, ' ') : '—'}</span>)}
        </div>
        <label className="field">
          Текст слайдов (одна строка — один слайд; можно исправить, если что-то прочиталось неверно)
          <textarea className="textarea" style={{ minHeight: 200 }} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
    </Modal>
  )
}

function fmtSize(n: number) {
  return n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ'
}

function AddLink({ folder, onClose, onDone }: { folder: number | null; onClose: () => void; onDone: () => void }) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [err, setErr] = useState('')
  const toast = useToast()
  const save = async () => {
    setErr('')
    let u = url.trim()
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u
    u = u.replace(/^http:\/\//i, 'https://')
    try {
      new URL(u)
    } catch {
      return setErr('Это не похоже на ссылку. Скопируйте адрес из браузера целиком.')
    }
    const form = new FormData()
    form.append('meta', JSON.stringify({ title: title.trim() || new URL(u).hostname, folder_id: folder, kind: 'link', url: u }))
    try {
      await api('/films', { form })
      toast('Ссылка добавлена')
      onDone()
    } catch (e: any) {
      setErr(e.message)
    }
  }
  return (
    <Modal
      title="Добавить ссылку"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={save} disabled={!url.trim()}>
            Добавить ссылку
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          Адрес
          <input className="input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/document/d/…" />
        </label>
        <label className="field">
          Название
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Например, Сценарий: 1 серия" />
        </label>
        <p className="muted small">Google Docs, Таблицы, Презентации, файлы с Google Диска и YouTube откроются прямо на сайте. Чтобы документ показался, в Google включите доступ «Все, у кого есть ссылка».</p>
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  )
}

/** Просмотр не-презентаций: PDF, аудио, видео, фото, текст, ссылки */
export function MaterialViewer({ film }: { film: Film }) {
  const k = viewKind(film)
  const src = film.file_id ? `/api/files/${film.file_id}?inline=1` : ''
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (k === 'text' && src) fetch(src).then((r) => r.text()).then(setText).catch(() => setText(''))
  }, [k, src])
  if (k === 'link') {
    const e = embedUrl(film.url)
    return (
      <div className="viewer">
        {e ? <iframe className="viewer-frame" src={e} title={film.title} allow="autoplay; fullscreen" referrerPolicy="no-referrer" /> : <Empty title="Эта ссылка открывается в новой вкладке" text="Встроенный просмотр работает для Google Docs, Таблиц, Презентаций, Google Диска и YouTube." />}
        <a className="btn primary" href={film.url} target="_blank" rel="noopener noreferrer">
          <Icon name="external" /> Открыть в новой вкладке
        </a>
      </div>
    )
  }
  return (
    <div className="viewer">
      {k === 'pdf' && <iframe className="viewer-frame" src={src} title={film.title} />}
      {k === 'audio' && (
        <div className="audio-card">
          <div className="audio-orb" aria-hidden="true">
            <Icon name="mic" />
          </div>
          <div className="audio-title">{film.title}</div>
          <audio controls preload="metadata" src={src} style={{ width: '100%' }} />
        </div>
      )}
      {k === 'video' && <video className="viewer-media" controls preload="metadata" src={src} playsInline />}
      {k === 'image' && <img className="viewer-media" src={src} alt={film.title} />}
      {k === 'text' && <pre className="viewer-text">{text ?? 'Загрузка…'}</pre>}
      {k === 'doc' && canPreviewDoc(film.file_name) && <DocPreview src={'/api/files/' + film.file_id} name={film.file_name} />}
      {((k === 'doc' && !canPreviewDoc(film.file_name)) || k === 'other') && <Empty title="Этот файл открывается на устройстве" text="Скачайте его кнопкой «Скачать» вверху: Word, Excel и другие документы откроются в своих программах." />}
    </div>
  )
}
