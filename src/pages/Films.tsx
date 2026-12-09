import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, fmtDate, plural, type Film, type FilmMeta, type Folder } from '../lib/api'
import { extractSlides, hasCyr, makePairs } from '../lib/ppt'
import { FolderTree, descendants, folderPathName } from '../components/FolderTree'
import { HoverText, useWords } from '../components/hover'
import { Empty, Icon, Modal, useAsync, useToast } from '../components/ui'
import { speak, lookup, isEnglish } from '../lib/dict'
import { emptyWord, fromLookup, saveWordsChunked } from './Dictionary'

const PPT_RE = /\.(pptx?|ppsx?|pot|potx)$/i

type UploadItem = { file: File; dirs: string[] }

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
  }, [all, fl, sel, q])

  const upload = async (items: UploadItem[]) => {
    const ppts = items.filter((i) => PPT_RE.test(i.file.name) && !i.file.name.startsWith('~$'))
    if (!ppts.length) return toast('Не нашёл файлов PowerPoint (.ppt, .pptx)', true)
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
        let slides: string[] = []
        try {
          slides = await extractSlides(file)
        } catch {
          /* текст не прочитался — сохраним файл всё равно */
        }
        const folder_id = await folderFor(dirs)
        const form = new FormData()
        form.append('file', file)
        form.append('meta', JSON.stringify({ title: file.name.replace(/\.[^.]+$/, ''), folder_id, slides, pair_offset: 2 }))
        await api('/films', { form })
        ok++
      } catch (e: any) {
        failed.push(`${file.name}: ${e.message}`)
      }
    }
    setProgress('')
    folders.reload()
    films.reload()
    toast(`Загружено ${plural(ok, 'файл', 'файла', 'файлов')}` + (failed.length ? `, не удалось: ${failed.length}` : ''), failed.length > 0)
    if (failed.length) console.warn(failed)
  }

  const move = async (id: number, folder: number | null) => {
    await api('/films/' + id, { method: 'PATCH', body: { folder_id: folder } })
    films.reload()
    toast('Перемещено')
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Фильмы</h1>
        <span className="muted">{sel && sel > 0 ? folderPathName(fl, sel) : ''}</span>
        <span className="grow" />
        <button className="btn" onClick={() => fileInp.current?.click()} disabled={!!progress}>
          <Icon name="upload" /> Файлы
        </button>
        <button className="btn primary" onClick={() => dirInp.current?.click()} disabled={!!progress}>
          <Icon name="folderPlus" /> Загрузить папку
        </button>
        <input ref={fileInp} type="file" multiple accept=".ppt,.pptx,.pps,.ppsx" hidden onChange={(e) => (upload(Array.from(e.target.files || []).map((file) => ({ file, dirs: [] }))), (e.target.value = ''))} />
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
                Перетащите сюда папку с презентациями: вложенные папки сохранятся.{' '}
                {sel && sel > 0 ? <>Загрузится в «{folderPathName(fl, sel)}».</> : null}
              </>
            )}
          </div>
          {all.length > 8 && <input className="input sm" style={{ width: '100%', marginBottom: 10 }} placeholder="Найти презентацию…" value={q} onChange={(e) => setQ(e.target.value)} />}
          <div className="panel">
            {films.loading ? (
              <div className="empty">Загрузка…</div>
            ) : list.length === 0 ? (
              <Empty title={all.length ? 'В этой папке пусто' : 'Презентаций пока нет'} text="Загрузите папку с PowerPoint-файлами по фильму. Слайды можно будет листать и учить парами: русский, а через слайд английский." />
            ) : (
              <div className="doc-list">
                {list.map((f) => (
                  <Link key={f.id} to={'/films/' + f.id} className="doc-item" draggable onDragStart={(e) => e.dataTransfer.setData('text/item', String(f.id))}>
                    <span className="doc-badge film">PPT</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h4>{f.title}</h4>
                      <div className="row small muted" style={{ gap: 10 }}>
                        <span>{plural(f.slide_count, 'слайд', 'слайда', 'слайдов')}</span>
                        {f.folder_id && sel === null && <span>{folderPathName(fl, f.folder_id)}</span>}
                        <span>{fmtDate(f.created_at)}</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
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
    if (!confirm(`Удалить «${film.title}» вместе с файлом?`)) return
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
          <Icon name="left" /> {film.folder_id ? folderPathName(fl, film.folder_id) : 'Все презентации'}
        </Link>
      </div>
      <div className="page-head">
        <h1>{film.title}</h1>
        <span className="muted">{plural(slides.length, 'слайд', 'слайда', 'слайдов')}</span>
        <span className="grow" />
        {film.file_id && (
          <a className="btn" href={'/api/files/' + film.file_id}>
            <Icon name="download" /> Оригинал
          </a>
        )}
        <button className="btn" onClick={() => setEditOpen(true)}>
          <Icon name="edit" /> Настроить
        </button>
        <button className="btn ghost danger icon" onClick={del} aria-label="Удалить">
          <Icon name="trash" />
        </button>
      </div>

      {slides.length === 0 ? (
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
                  <Icon name="rotate" /> {enFirst ? 'Сначала английский' : 'Сначала русский'}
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
