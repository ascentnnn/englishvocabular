import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react'
import { PdfExport } from '../components/PdfExport'
import { useMe } from '../App'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, LEVELS, POS_RU, STATUS, plural, type Word } from '../lib/api'
import { dictLinks, isEnglish, lookup, speak, prefAudio, translate, type Lookup } from '../lib/dict'
import { getLang, isDe, poLang } from '../lib/lang'
import { Article } from '../components/Article'
import { HW, useWords } from '../components/hover'
import { copyText, Empty, Icon, Modal, useAsync, useToast } from '../components/ui'

type SortKey = 'new' | 'old' | 'az' | 'za' | 'level' | 'pos' | 'status'
const SORTS: [SortKey, string][] = [
  ['new', 'Сначала новые'],
  ['old', 'Сначала старые'],
  ['az', 'По алфавиту А→Я'],
  ['za', 'По алфавиту Я→А'],
  ['level', 'По уровню'],
  ['pos', 'По части речи'],
]

/** Сохранение многих слов порциями (лимит запросов D1 на бесплатном тарифе) */
export async function saveWordsChunked(items: any[]): Promise<Word[]> {
  const out: Word[] = []
  for (let i = 0; i < items.length; i += 150) {
    const r = await api<{ words: Word[] }>('/words', { body: { words: items.slice(i, i + 150) } })
    out.push(...r.words)
  }
  return out
}

function sortProps(keys: string[]) {
  return {
    tabIndex: 0,
    role: 'columnheader',
    onKeyDown: (e: RKeyboardEvent<HTMLElement>) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click(); }
    },
    'data-keys': keys.join(','),
  };
}

export function emptyWord(): Omit<Word, 'id' | 'created_at' | 'updated_at'> {
  return { word: '', translation: '', transcription_uk: '', transcription_us: '', audio_uk: '', audio_us: '', pos: '', level: '', definition: '', example: '', tags: '', notes: '', status: 0, starred: 0, gender: '', plural: '' }
}

export function fromLookup(l: Lookup) {
  return {
    transcription_uk: l.transcription_uk,
    transcription_us: l.transcription_us,
    audio_uk: l.audio_uk,
    audio_us: l.audio_us,
    pos: l.pos,
    level: l.level,
    definition: l.definition,
    example: l.example,
    gender: l.gender || '',
    plural: l.plural || '',
  }
}

/** Разбор вставленного списка: «word — перевод», «word<TAB>перевод», «word; перевод», «word = перевод» */
export function parseList(text: string): { word: string; translation: string }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\d+[.)]\s*/, '').replace(/^[-•*]\s*/, ''))
    .filter(Boolean)
    .map((l) => {
      const m = /^(.*?)\s*(?:\t|\s[-–—=:]\s|[–—;=])\s*(.*)$/.exec(l)
      if (m && m[1].trim() && m[2].trim()) {
        let a = m[1].trim()
        let b = m[2].trim()
        // если первым идёт русский — меняем местами
        if (/[а-яё]/i.test(a) && !/[а-яё]/i.test(b)) [a, b] = [b, a]
        return { word: a, translation: b }
      }
      return { word: l, translation: '' }
    })
    .filter((x) => x.word)
}

export function DictionaryPage() {
  const { words, loaded, setWords } = useWords()
  const toast = useToast()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<SortKey>(() => (localStorage.getItem('dict-sort') as SortKey) || 'new')
  const [fStatus, setFStatus] = useState('')
  const [fLevel, setFLevel] = useState('')
  const [fPos, setFPos] = useState('')
  const [fTag, setFTag] = useState('')
  const [fStar, setFStar] = useState(false)
  const [moreFilters, setMoreFilters] = useState(false)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const lastClicked = useRef<number | null>(null)
  const [editing, setEditing] = useState<Word | null>(null)
  const [importText, setImportText] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<number | null>(null)

  useEffect(() => localStorage.setItem('dict-sort', sort), [sort])

  useEffect(() => {
    const f = Number(params.get('focus'))
    if (f && loaded) {
      setFocusId(f)
      setFilter('')
      setTimeout(() => document.getElementById('w' + f)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
      setTimeout(() => setFocusId(null), 2500)
      params.delete('focus')
      setParams(params, { replace: true })
    }
  }, [params, loaded, setParams])

  const allTags = useMemo(() => Array.from(new Set(words.flatMap((w) => w.tags.split(',').map((t) => t.trim()).filter(Boolean)))).sort(), [words])
  const allPos = useMemo(() => Array.from(new Set(words.map((w) => w.pos).filter(Boolean))).sort(), [words])

  const list = useMemo(() => {
    const q = filter.toLowerCase().replace(/ё/g, 'е').trim()
    let l = words.filter((w) => {
      if (fStatus !== '' && String(w.status) !== fStatus) return false
      if (fLevel && (fLevel === '-' ? w.level : w.level !== fLevel)) return false
      if (fPos && w.pos !== fPos) return false
      if (fTag && !w.tags.split(',').map((t) => t.trim()).includes(fTag)) return false
      if (fStar && !w.starred) return false
      if (q && !`${w.word} ${w.translation} ${w.definition} ${w.tags} ${w.notes} ${w.example}`.toLowerCase().replace(/ё/g, 'е').includes(q)) return false
      return true
    })
    const cmpStr = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' })
    const lv = (s: string) => (s ? LEVELS.indexOf(s) : 99)
    l = [...l].sort((a, b) => {
      switch (sort) {
        case 'old':
          return a.created_at - b.created_at
        case 'az':
          return cmpStr(a.word, b.word)
        case 'za':
          return cmpStr(b.word, a.word)
        case 'level':
          return lv(a.level) - lv(b.level) || cmpStr(a.word, b.word)
        case 'pos':
          return cmpStr(a.pos || 'я', b.pos || 'я') || cmpStr(a.word, b.word)
        case 'status':
          return a.status - b.status || cmpStr(a.word, b.word)
        default:
          return b.created_at - a.created_at
      }
    })
    return l
  }, [words, filter, sort, fStatus, fLevel, fPos, fTag, fStar])

  const selected = useMemo(() => list.filter((w) => sel.has(w.id)), [list, sel])
  // Большой словарь рисуем порциями: сначала 120 строк, остальные — по мере прокрутки.
  const PAGE = 120
  const [limit, setLimit] = useState(PAGE)
  useEffect(() => setLimit(PAGE), [list.length === 0, fStatus, filter])
  useEffect(() => {
    if (!focusId) return
    const i = list.findIndex((w) => w.id === focusId)
    if (i >= limit) setLimit(i + PAGE)
  }, [focusId]) // eslint-disable-line react-hooks/exhaustive-deps
  const more = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = more.current
    if (!el || limit >= list.length) return
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((n) => n + PAGE * 2), { rootMargin: '800px' })
    io.observe(el)
    return () => io.disconnect()
  }, [limit, list.length])
  const shown = useMemo(() => list.slice(0, limit), [list, limit])

  const toggle = (id: number, e: React.MouseEvent | React.ChangeEvent) => {
    const shift = (e as React.MouseEvent).shiftKey || ((e.nativeEvent as MouseEvent)?.shiftKey ?? false)
    setSel((s) => {
      const n = new Set(s)
      if (shift && lastClicked.current !== null) {
        const a = list.findIndex((w) => w.id === lastClicked.current)
        const b = list.findIndex((w) => w.id === id)
        if (a >= 0 && b >= 0) {
          const on = !s.has(id)
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) on ? n.add(list[i].id) : n.delete(list[i].id)
          return n
        }
      }
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
    lastClicked.current = id
  }
  const allOn = list.length > 0 && list.every((w) => sel.has(w.id))
  const toggleAll = () => setSel(allOn ? new Set() : new Set(list.map((w) => w.id)))

  // Ctrl+A / Ctrl+C / Delete по выделению, когда фокус не в поле ввода
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable || document.querySelector('.modal')) return
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'ф')) {
        e.preventDefault()
        setSel(new Set(list.map((w) => w.id)))
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'с') && selected.length && !window.getSelection()?.toString()) {
        e.preventDefault()
        copySel()
      } else if (e.key === 'Escape') setSel(new Set())
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const copySel = async () => {
    const text = selected.map((w) => `${w.word}\t${w.translation}`).join('\n')
    if (await copyText(text)) toast(`Скопировано ${plural(selected.length, 'слово', 'слова', 'слов')}. Можно вставить в карточки, Excel или Quizlet.`)
  }

  const bulk = async (action: string, value?: unknown) => {
    const ids = selected.map((w) => w.id)
    if (!ids.length) return
    if (action === 'delete' && !confirm(`Удалить ${plural(ids.length, 'слово', 'слова', 'слов')}? Это нельзя отменить.`)) return
    try {
      await api('/words/bulk', { body: { ids, action, value } })
      if (action === 'delete') {
        setWords((l) => l.filter((w) => !sel.has(w.id)))
        setSel(new Set())
        toast('Удалено')
      } else {
        const r = await api<{ words: Word[] }>('/words')
        setWords(() => r.words)
        toast('Готово')
      }
    } catch (e: any) {
      toast(e.message, true)
    }
  }

  const [pdfOpen, setPdfOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const { me } = useMe()
  const toCards = () => {
    sessionStorage.setItem('draft-cards', JSON.stringify(selected.map((w) => ({ term: w.word, definition: w.translation || w.definition, word_id: w.id }))))
    nav('/cards/new')
  }

  const patchWord = async (w: Word, patch: Partial<Word>) => {
    const next = { ...w, ...patch }
    setWords((l) => l.map((x) => (x.id === w.id ? next : x)))
    try {
      await api('/words/' + w.id, { method: 'PUT', body: next })
    } catch (e: any) {
      toast(e.message, true)
    }
  }

  const delOne = async (w: Word) => {
    if (!confirm(`Удалить «${w.word}»?`)) return
    await api('/words/bulk', { body: { ids: [w.id], action: 'delete' } })
    setWords((l) => l.filter((x) => x.id !== w.id))
  }

  const hasFilters = filter || fStatus || fLevel || fPos || fTag || fStar

  return (
    <div className="page">
      <div className="page-head">
        <h1>Словарь</h1>
        {words.length > 0 && <span className="count">{plural(words.length, 'слово', 'слова', 'слов')}</span>}
        <span className="grow" />
        <button className="btn" onClick={() => setImportText('')}>
          <Icon name="upload" /> Вставить списком
        </button>
      </div>

      <QuickAdd onAdded={(w) => setWords((l) => [w, ...l])} onPasteList={(t) => setImportText(t)} />

      <div className="filters">
        <input className="input sm" style={{ minWidth: 220, flex: '1 1 220px', maxWidth: 420 }} placeholder="Найти в словаре…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Найти в словаре" />
        <select className="select sm" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Сортировка">
          {SORTS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <button className={'btn sm' + (moreFilters || fLevel || fPos || fTag || fStar ? ' accent' : '')} onClick={() => setMoreFilters(!moreFilters)} aria-expanded={moreFilters}>
          <Icon name="tag" /> Фильтры
        </button>
      </div>
      {moreFilters && (
        <div className="toolbar">
          <select className="select sm" value={fLevel} onChange={(e) => setFLevel(e.target.value)} aria-label="Уровень">
            <option value="">Любой уровень</option>
            {LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
            <option value="-">Без уровня</option>
          </select>
          <select className="select sm" value={fPos} onChange={(e) => setFPos(e.target.value)} aria-label="Часть речи">
            <option value="">Все части речи</option>
            {allPos.map((p) => (
              <option key={p} value={p}>
                {POS_RU[p] || p}
              </option>
            ))}
          </select>
          <select className="select sm" value={fTag} onChange={(e) => setFTag(e.target.value)} aria-label="Тег">
            <option value="">Все теги</option>
            {allTags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <label className="row small" style={{ fontWeight: 600 }}>
            <input type="checkbox" className="cbx" checked={fStar} onChange={(e) => setFStar(e.target.checked)} /> Только избранное
          </label>
          {hasFilters && (
            <button className="btn sm ghost" onClick={() => (setFilter(''), setFStatus(''), setFLevel(''), setFPos(''), setFTag(''), setFStar(false))}>
              Сбросить всё
            </button>
          )}
        </div>
      )}

      {selected.length > 0 && (
        <SelectionDock
          count={selected.length}
          onClear={() => setSel(new Set())}
          onCards={toCards}
          onCopy={copySel}
          onPdf={() => setPdfOpen(true)}
          addToSet={<AddToSet words={selected} onNew={toCards} />}
          onSend={me.user.is_admin ? () => setSendOpen(true) : undefined}
          onTag={(t) => bulk('addTag', t)}
          onStar={() => bulk('starred', 1)}
          onDelete={() => bulk('delete')}
        />
      )}
      {pdfOpen && <PdfExport words={selected} onClose={() => setPdfOpen(false)} />}
      {sendOpen && <SendToUser words={selected} onClose={() => setSendOpen(false)} />}

      <div className="panel" style={{ overflowX: 'auto' }}>
        {!loaded ? (
          <div className="empty">Загрузка…</div>
        ) : words.length === 0 ? (
          <Empty title="Здесь будут ваши слова" text={isDe() ? 'Впишите немецкое слово в поле выше, можно с артиклем (der Hund), и нажмите Enter: артикль, множественное число, произношение, звук и перевод подтянутся сами.' : 'Впишите английское слово в поле выше и нажмите Enter: транскрипция, звук, перевод и уровень подтянутся сами.'} />
        ) : list.length === 0 ? (
          <Empty title="Ничего не подходит" text="Измените фильтр или сбросьте его." />
        ) : (
          <div className="table-scroll"><table className="words">
            <thead>
              <tr>
                <th className="cb">
                  <input type="checkbox" className="cbx" checked={allOn} onChange={toggleAll} aria-label="Выбрать все" />
                </th>
                <th style={{ width: 28 }} />
                <th className="sortable" {...sortProps(['az','za'])} onClick={() => setSort(sort === 'az' ? 'za' : 'az')}>
                  Слово {sort === 'az' ? '↓' : sort === 'za' ? '↑' : ''}
                </th>
                <th>Перевод</th>
                <th className="hide-m sortable" {...sortProps(['pos'])} onClick={() => setSort('pos')}>
                  Часть речи
                </th>
                <th className="sortable lv-col" {...sortProps(['level'])} onClick={() => setSort('level')}>
                  Уровень
                </th>
                <th className="hide-m">Определение</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((w) => (
                <tr key={w.id} id={'w' + w.id} className={sel.has(w.id) || focusId === w.id ? 'sel' : ''}>
                  <td className="cb">
                    <input type="checkbox" className="cbx" checked={sel.has(w.id)} onClick={(e) => toggle(w.id, e)} onChange={() => {}} aria-label={'Выбрать ' + w.word} />
                  </td>
                  <td>
                    <button className={'star' + (w.starred ? ' on' : '')} onClick={() => patchWord(w, { starred: w.starred ? 0 : 1 })} aria-label="Избранное">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" />
                      </svg>
                    </button>
                  </td>
                  <td className="w">
                    <Article g={w.gender} />
                    <HW w={w.word} />{' '}
                    <button className="speak" onClick={() => speak(w.word, prefAudio(w))} aria-label="Произнести">
                      <Icon name="sound" />
                    </button>
                    {(w.transcription_uk || w.transcription_us) && <div className="ipa small" style={{ fontWeight: 400 }}>{w.transcription_uk || w.transcription_us}</div>}
                    {w.plural && <div className="muted small" style={{ fontWeight: 400, fontFamily: 'var(--ui)', letterSpacing: 0 }}>{w.plural}</div>}
                    {w.tags && (
                      <div className="row" style={{ gap: 4, marginTop: 4 }}>
                        {w.tags
                          .split(',')
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .map((t) => (
                            <button key={t} className="tagchip" onClick={() => (setFTag(t), setMoreFilters(true))}>
                              #{t}
                            </button>
                          ))}
                      </div>
                    )}
                  </td>
                  <td className="tr">{w.translation}</td>
                  <td className="hide-m muted small">{POS_RU[w.pos] || w.pos}</td>
                  <td className="lv-col">{w.level && <span className={`chip lv lv-${w.level}`}>{w.level}</span>}</td>
                  <td className="hide-m">
                    <div className="def">{w.definition}</div>
                  </td>
                  <td className="wrow-actions">
                    <button className="btn ghost icon" onClick={() => setEditing(w)} aria-label="Изменить">
                      <Icon name="edit" />
                    </button>
                    <button className="btn ghost icon" onClick={() => delOne(w)} aria-label="Удалить">
                      <Icon name="trash" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {limit < list.length && (
            <div ref={more} className="more-rows">
              <button className="btn" onClick={() => setLimit((n) => n + PAGE * 4)}>
                Показать ещё ({list.length - limit})
              </button>
            </div>
          )}
          </div>
        )}
      </div>
      {list.length > 0 && <p className="muted small">Подсказка: Shift+клик выделяет диапазон, Ctrl+A — все показанные слова, Ctrl+C — скопировать выбранные.</p>}

      {editing && (
        <WordEditor
          word={editing}
          onClose={() => setEditing(null)}
          onSaved={(w) => {
            setWords((l) => l.map((x) => (x.id === w.id ? w : x)))
            setEditing(null)
          }}
        />
      )}
      {importText !== null && (
        <ImportModal
          initial={importText}
          onClose={() => setImportText(null)}
          onDone={(added) => {
            setWords((l) => [...added, ...l])
            setImportText(null)
          }}
        />
      )}
    </div>
  )
}

function QuickAdd({ onAdded, onPasteList }: { onAdded: (w: Word) => void; onPasteList: (t: string) => void }) {
  const { words } = useWords()
  const toast = useToast()
  const [word, setWord] = useState('')
  const [tr, setTr] = useState('')
  const [trSuggest, setTrSuggest] = useState('')
  const [info, setInfo] = useState<Lookup | null>(null)
  const [busy, setBusy] = useState(false)
  // Можно писать по-русски: сайт переведёт на немецкий (или английский) и добавит слово как обычно.
  const [fromRu, setFromRu] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const isRu = /[а-яё]/i.test(word)

  useEffect(() => {
    const w = word.trim()
    setInfo(null)
    setTrSuggest('')
    setFromRu('')
    if (w.length >= 2 && /[а-яё]/i.test(w)) {
      const t = setTimeout(async () => {
        const res = await translate(w, 'ru', getLang())
        const first = (res || '').split(',')[0].trim()
        if (!first) return
        setFromRu(first)
        lookup(first).then(setInfo)
      }, 450)
      return () => clearTimeout(t)
    }
    if (w.length < 2 || !isEnglish(w)) return
    const t = setTimeout(() => {
      lookup(w).then((r) => r.word === w.toLowerCase() && setInfo(r))
      translate(w).then(setTrSuggest)
    }, 450)
    return () => clearTimeout(t)
  }, [word])

  const dup = words.find((x) => x.word.toLowerCase() === (info?.canonical || fromRu || word).trim().toLowerCase())

  const add = async () => {
    const w = word.trim()
    if (!w) return
    setBusy(true)
    try {
      let target = w
      let translation = tr.trim()
      if (/[а-яё]/i.test(w)) {
        target = fromRu || (await translate(w, 'ru', getLang())).split(',')[0].trim()
        if (!target) throw new Error('Не получилось перевести. Проверьте интернет или впишите слово ' + poLang() + '.')
        translation = translation || w
      }
      const l = info && info.word === target.toLowerCase() ? info : await lookup(target)
      translation = translation || trSuggest || (await translate(target))
      const r = await api<{ words: Word[] }>('/words', { body: { ...emptyWord(), ...fromLookup(l), word: l.canonical || target, translation } })
      onAdded(r.words[0])
      setWord('')
      setTr('')
      setInfo(null)
      setFromRu('')
      ref.current?.focus()
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <form
        className="quickadd"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          ref={ref}
          className="input en"
          placeholder={isDe() ? 'Слово по-немецки или по-русски' : 'Слово по-английски или по-русски'} aria-label={'Слово ' + poLang()}
          value={word}
          onChange={(e) => setWord(e.target.value)}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text')
            if (t.includes('\n')) {
              e.preventDefault()
              onPasteList(t)
            }
          }}
          // на телефоне не открываем клавиатуру сразу при входе в словарь
          autoFocus={typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches}
        />
        <input className="input" placeholder={isRu ? 'Перевод: ' + word.trim() : trSuggest ? `Перевод: ${trSuggest}` : 'Перевод подставится сам'} aria-label="Перевод" value={tr} onChange={(e) => setTr(e.target.value)} />
        <button className="btn primary" disabled={!word.trim() || busy}>
          <Icon name="plus" /> {busy ? 'Добавляю…' : 'Добавить слово'}
        </button>
      {(info || dup || fromRu) && word.trim() && (
        <div className="qa-info">
          {fromRu && (
            <span>
              Добавится как <b className="en">{info?.canonical && info.gender ? <Article g={info.gender} /> : null}{info?.canonical || fromRu}</b> — {word.trim()}
            </span>
          )}
          {dup && <span className="chip st1">Уже есть в словаре</span>}
          {info && (
            <>
              <button type="button" className="speak" onClick={() => speak(fromRu || word, prefAudio(info))} aria-label="Произнести">
                <Icon name="sound" />
              </button>
              {isDe() ? (
                <>
                  {info.canonical && !fromRu && (
                    <b className="en">
                      <Article g={info.gender} />
                      {info.canonical}
                    </b>
                  )}
                  {info.transcription_uk && <span className="ipa">{info.transcription_uk}</span>}
                  {info.plural && <span className="muted">{info.plural}</span>}
                </>
              ) : (
                <>
                  {info.transcription_uk && <span className="ipa">UK {info.transcription_uk}</span>}
                  {info.transcription_us && <span className="ipa">US {info.transcription_us}</span>}
                </>
              )}
              {info.pos && <span className="muted">{POS_RU[info.pos] || info.pos}</span>}
              {info.level && <span className={`chip lv lv-${info.level}`}>{info.level}</span>}
              {info.definition && <span style={{ flex: '1 1 300px' }}>{info.definition}</span>}
              {!info.found && <span>Определение не нашлось, но слово можно добавить.</span>}
            </>
          )}
        </div>
      )}
      </form>
    </div>
  )
}

export function WordEditor({ word, onClose, onSaved }: { word: Word; onClose: () => void; onSaved: (w: Word) => void }) {
  const [w, setW] = useState<Word>(word)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const set = (k: keyof Word) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setW({ ...w, [k]: k === 'status' ? Number(e.target.value) : e.target.value })
  const autofill = async () => {
    if (!w.word.trim()) return toast('Сначала впишите слово ' + poLang(), true)
    setBusy(true)
    try {
      const [l, t] = await Promise.all([lookup(w.word), translate(w.word)])
      const f = fromLookup(l)
      const filled: string[] = []
      const next: any = { ...w }
      if (l.canonical && l.canonical !== w.word && l.canonical.toLowerCase() === w.word.replace(/^(der|die|das)\s+/i, '').toLowerCase()) next.word = l.canonical
      for (const [k, v] of Object.entries(f)) if (v && !next[k]) { next[k] = v; filled.push(k) }
      if (t && !next.translation) { next.translation = t; filled.push('translation') }
      setW(next)
      if (filled.length) toast('Заполнено: ' + plural(filled.length, 'поле', 'поля', 'полей'))
      else if (!l.found && !t) toast('Ничего не нашлось. Проверьте написание или интернет.', true)
      else toast('Все поля уже заполнены. Очистите поле, чтобы заполнить его заново.')
    } catch {
      toast('Не удалось связаться со словарём. Проверьте интернет.', true)
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    try {
      const r = await api<{ word: Word }>('/words/' + w.id, { method: 'PUT', body: w })
      onSaved(r.word)
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  return (
    <Modal
      title="Слово"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={autofill} disabled={busy}>
            <Icon name="wand" /> {busy ? 'Ищу…' : 'Заполнить автоматически'}
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={save}>
            Сохранить
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="grid2">
          <label className="field">
            Слово
            <input className="input en" value={w.word} onChange={set('word')} />
          </label>
          <label className="field">
            Перевод
            <input className="input" value={w.translation} onChange={set('translation')} />
          </label>
          {isDe() ? (
            <>
              <label className="field">
                Произношение (IPA)
                <input className="input ipa" value={w.transcription_uk} onChange={set('transcription_uk')} />
              </label>
              <div className="grid2">
                <label className="field">
                  Род (артикль)
                  <select className="select" value={w.gender || ''} onChange={set('gender')}>
                    <option value="">—</option>
                    <option value="m">der (мужской)</option>
                    <option value="f">die (женский)</option>
                    <option value="n">das (средний)</option>
                    <option value="pl">die (только мн. ч.)</option>
                  </select>
                </label>
                <label className="field">
                  {w.pos === 'verb' ? 'Формы глагола' : w.pos === 'adjective' ? 'Степени сравнения' : 'Множественное число'}
                  <input className="input en" value={w.plural || ''} onChange={set('plural')} placeholder={w.pos === 'verb' ? 'ging, ist gegangen' : 'die Hunde'} />
                </label>
              </div>
            </>
          ) : (
            <>
              <label className="field">
                Транскрипция (брит.)
                <input className="input ipa" value={w.transcription_uk} onChange={set('transcription_uk')} />
              </label>
              <label className="field">
                Транскрипция (амер.)
                <input className="input ipa" value={w.transcription_us} onChange={set('transcription_us')} />
              </label>
            </>
          )}
          <label className="field">
            Часть речи
            <select className="select" value={w.pos} onChange={set('pos')}>
              <option value="">—</option>
              {Object.entries(POS_RU).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} ({k})
                </option>
              ))}
              {w.pos && !POS_RU[w.pos] && <option value={w.pos}>{w.pos}</option>}
            </select>
          </label>
          <div className="grid2">
            <label className="field">
              Уровень
              <select className="select" value={w.level} onChange={set('level')}>
                <option value="">—</option>
                {LEVELS.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <label className="field">
          Определение
          <textarea className="textarea" value={w.definition} onChange={set('definition')} />
        </label>
        <label className="field">
          Пример
          <input className="input en" value={w.example} onChange={set('example')} />
        </label>
        <div className="grid2">
          <label className="field">
            Теги (через запятую)
            <input className="input" value={w.tags} onChange={set('tags')} placeholder="Косичка, серия 1" />
          </label>
          <label className="field">
            Заметки
            <input className="input" value={w.notes} onChange={set('notes')} />
          </label>
        </div>
        <div className="row small">
          {isDe() ? (
            <button className="btn sm" onClick={() => speak(w.word, w.audio_uk, 'de')}>
              <Icon name="sound" /> Послушать
            </button>
          ) : (
            <>
              <button className="btn sm" onClick={() => speak(w.word, w.audio_uk, 'uk')}>
                <Icon name="sound" /> UK
              </button>
              <button className="btn sm" onClick={() => speak(w.word, w.audio_us, 'us')}>
                <Icon name="sound" /> US
              </button>
            </>
          )}
          {dictLinks(w.word).map((l) => (
            <a key={l.name} href={l.url} target="_blank" rel="noreferrer">
              {l.name}
            </a>
          ))}
        </div>
      </div>
    </Modal>
  )
}

function ImportModal({ initial, onClose, onDone }: { initial: string; onClose: () => void; onDone: (w: Word[]) => void }) {
  const [text, setText] = useState(initial)
  const [auto, setAuto] = useState(true)
  const [tag, setTag] = useState('')
  const [progress, setProgress] = useState('')
  const toast = useToast()
  const { words } = useWords()
  const parsed = useMemo(() => parseList(text), [text])
  const existing = new Set(words.map((w) => w.word.toLowerCase()))
  const fresh = parsed.filter((p) => !existing.has(p.word.toLowerCase()))

  const go = async () => {
    const items: any[] = []
    let i = 0
    for (const p of fresh) {
      i++
      let extra = {}
      let translation = p.translation
      if (auto) {
        setProgress(`Ищу транскрипцию и определения: ${i} из ${fresh.length}`)
        const [l, t] = await Promise.all([lookup(p.word), translation ? Promise.resolve(translation) : translate(p.word)])
        extra = { ...fromLookup(l), canonical: l.canonical }
        translation = t
      }
      items.push({ ...emptyWord(), ...extra, word: (extra as any).canonical || p.word, translation, tags: tag })
    }
    setProgress('Сохраняю…')
    try {
      const saved = await saveWordsChunked(items)
      toast(`Добавлено ${plural(saved.length, 'слово', 'слова', 'слов')}`)
      onDone(saved)
    } catch (e: any) {
      toast(e.message, true)
      setProgress('')
    }
  }

  return (
    <Modal
      title="Добавить списком"
      onClose={onClose}
      wide
      footer={
        <>
          {progress && <span className="muted small">{progress}</span>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={go} disabled={!fresh.length || !!progress}>
            Добавить {fresh.length ? plural(fresh.length, 'слово', 'слова', 'слов') : ''}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          По одному слову на строку. Перевод можно отделить тире, табуляцией (из Excel), точкой с запятой или знаком «=». Порядок «перевод — слово» тоже поймём.
        </p>
        <textarea className="textarea en" style={{ minHeight: 200 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'look forward to — с нетерпением ждать\nhang up on sb\tбросать трубку\nfigure out'} autoFocus />
        <div className="row">
          <label className="row small">
            <input type="checkbox" className="cbx" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Подтянуть транскрипцию, звук, определение, уровень и перевод
          </label>
          <span className="spacer" />
          <input className="input sm" placeholder="Тег для всех (необязательно)" value={tag} onChange={(e) => setTag(e.target.value)} />
        </div>
        {parsed.length > 0 && (
          <div className="panel" style={{ maxHeight: 220, overflow: 'auto' }}>
            <table className="plain">
              <tbody>
                {parsed.map((p, i) => (
                  <tr key={i} style={existing.has(p.word.toLowerCase()) ? { opacity: 0.45 } : undefined}>
                    <td className="en" style={{ fontWeight: 600 }}>
                      {p.word}
                    </td>
                    <td>{p.translation || <span className="muted">переведём автоматически</span>}</td>
                    <td className="muted small">{existing.has(p.word.toLowerCase()) ? 'уже есть' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}

function AddToSet({ words, onNew }: { words: Word[]; onNew: () => void }) {
  const [open, setOpen] = useState(false)
  const [sets, setSets] = useState<{ id: number; title: string; count: number }[] | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const toast = useToast()
  useEffect(() => {
    if (open) api<{ sets: any[] }>('/sets').then((r) => setSets(r.sets))
  }, [open])
  const add = async (id: number) => {
    setBusy(id)
    try {
      const r = await api<{ set: any; cards: any[] }>('/sets/' + id)
      const have = new Set(r.cards.map((c) => c.term.toLowerCase()))
      const extra = words.filter((w) => !have.has(w.word.toLowerCase())).map((w) => ({ term: w.word, definition: w.translation || w.definition, word_id: w.id }))
      await api('/sets/' + id, { method: 'PUT', body: { title: r.set.title, description: r.set.description, cards: [...r.cards, ...extra] } })
      toast(extra.length ? `Добавлено в «${r.set.title}»: ${plural(extra.length, 'карточка', 'карточки', 'карточек')}` : `Эти слова уже есть в «${r.set.title}»`)
      setOpen(false)
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <button className="dock-btn" onClick={() => setOpen(true)}>
        <Icon name="plus" />
        <span>В набор</span>
      </button>
      {open && (
        <Modal title={`Добавить ${plural(words.length, 'слово', 'слова', 'слов')} в набор`} onClose={() => setOpen(false)}>
          <p className="muted" style={{ marginTop: 0 }}>Выберите набор карточек. Слова, которые там уже есть, не задвоятся.</p>
          <div className="pick-sets">
            <button className="pick-set new" onClick={() => (setOpen(false), onNew())}>
              <span className="pick-ico"><Icon name="plus" /></span>
              <span><b>Новый набор</b><small>Создать из выбранных слов</small></span>
            </button>
            {sets === null ? (
              <div className="muted small" style={{ padding: 12 }}>Загружаю наборы…</div>
            ) : (
              sets.map((s) => (
                <button key={s.id} className="pick-set" onClick={() => add(s.id)} disabled={busy !== null}>
                  <span className="pick-ico"><Icon name="cards" /></span>
                  <span><b>{s.title}</b><small>{busy === s.id ? 'Добавляю…' : plural(s.count, 'карточка', 'карточки', 'карточек')}</small></span>
                  <Icon name="right" />
                </button>
              ))
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

/** Панель действий с выбранными словами: снизу экрана, крупные подписанные кнопки */
function SelectionDock(p: {
  count: number
  onClear: () => void
  onCards: () => void
  onCopy: () => void
  onPdf: () => void
  addToSet: React.ReactNode
  onSend?: () => void
  onTag: (t: string) => void
  onStar: () => void
  onDelete: () => void
}) {
  const [more, setMore] = useState(false)
  const [tagOpen, setTagOpen] = useState(false)
  const [tag, setTag] = useState('')
  const close = () => setMore(false)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal-bg') && (more ? setMore(false) : p.onClear())
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [more]) // eslint-disable-line
  return (
    <>
      <div className="dock" role="toolbar" aria-label="Действия с выбранными словами">
        <div className="dock-count">
          <b>{p.count}</b> {plural(p.count, 'слово', 'слова', 'слов').split(' ').slice(1).join(' ')} выбрано
        </div>
        <button className="dock-btn main" onClick={p.onCards}>
          <Icon name="cards" />
          <span>Учить карточками</span>
        </button>
        <span className="dock-set">{p.addToSet}</span>
        <button className="dock-btn copy" onClick={p.onCopy}>
          <Icon name="copy" />
          <span>Копировать</span>
        </button>
        <button className="dock-btn" onClick={p.onPdf}>
          <Icon name="file" />
          <span>PDF</span>
        </button>
        <div className="dock-more">
          <button className="dock-btn" onClick={() => setMore(!more)} aria-expanded={more} aria-haspopup="menu">
            <Icon name="grid" />
            <span>Ещё</span>
          </button>
          {more && (
            <div className="dock-menu" role="menu">
              {p.onSend && (
                <>
                  <button role="menuitem" onClick={() => (p.onSend!(), close())}>
                    <Icon name="user" /> Отправить пользователю
                  </button>
                  <hr />
                </>
              )}
              <button role="menuitem" className="only-m" onClick={() => (p.onCopy(), close())}>
                <Icon name="copy" /> Копировать
              </button>
              <button role="menuitem" onClick={() => (setTagOpen(true), close())}>
                <Icon name="tag" /> Добавить тег
              </button>
              <button role="menuitem" onClick={() => (p.onStar(), close())}>
                <Icon name="star" /> В избранное
              </button>
              <hr />
              <button role="menuitem" className="danger" onClick={() => (p.onDelete(), close())}>
                <Icon name="trash" /> Удалить
              </button>
            </div>
          )}
        </div>
        <button className="dock-x" onClick={p.onClear} aria-label="Снять выделение" title="Снять выделение (Esc)">
          <Icon name="x" />
        </button>
      </div>
      {tagOpen && (
        <Modal
          title="Добавить тег"
          onClose={() => setTagOpen(false)}
          footer={
            <>
              <button className="btn" onClick={() => setTagOpen(false)}>
                Отмена
              </button>
              <button className="btn primary" disabled={!tag.trim()} onClick={() => (p.onTag(tag.trim()), setTagOpen(false), setTag(''))}>
                Добавить тег
              </button>
            </>
          }
        >
          <label className="field">
            Тег для {plural(p.count, 'выбранного слова', 'выбранных слов', 'выбранных слов').replace(/^\d+ /, '')}
            <input className="input" autoFocus value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Например, Косичка или путешествия" onKeyDown={(e) => e.key === 'Enter' && tag.trim() && (p.onTag(tag.trim()), setTagOpen(false), setTag(''))} />
          </label>
        </Modal>
      )}
    </>
  )
}


/** Админ: отправить выбранные слова в словарь другого человека (в тот же язык). Копии, со всеми полями. */
function SendToUser({ words, onClose }: { words: Word[]; onClose: () => void }) {
  const toast = useToast()
  const users = useAsync(() => api<{ users: { id: number; login: string; name: string }[] }>('/admin/users'), [])
  const { me } = useMe()
  const [to, setTo] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const list = (users.data?.users || []).filter((u) => u.id !== me.user.id)
  const send = async () => {
    if (!to) return
    setBusy(true)
    try {
      const r = await api<{ added: number; skipped: number }>(`/admin/users/${to}/words`, { body: { words } })
      const u = list.find((x) => x.id === to)
      toast(`${u?.name || u?.login}: добавлено ${plural(r.added, 'слово', 'слова', 'слов')}` + (r.skipped ? `, уже были: ${r.skipped}` : ''))
      onClose()
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={`Отправить ${plural(words.length, 'слово', 'слова', 'слов')}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" disabled={!to || busy} onClick={send}>
            {busy ? 'Отправляю…' : 'Отправить'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Слова появятся в {isDe() ? 'немецком' : 'английском'} словаре выбранного человека. Слова, которые у него уже есть, пропустятся.
      </p>
      <div className="stack" style={{ gap: 6 }}>
        {users.loading && <div className="muted">Загрузка…</div>}
        {list.map((u) => (
          <label key={u.id} className="check" style={{ padding: '6px 4px' }}>
            <input type="radio" name="to" checked={to === u.id} onChange={() => setTo(u.id)} /> <b>{u.name || u.login}</b> <span className="muted small">{u.login}</span>
          </label>
        ))}
      </div>
    </Modal>
  )
}
