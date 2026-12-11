import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, fmtDate, plural, STATUS, type Card, type CardSet } from '../lib/api'
import { isEnglish, speak, translate } from '../lib/dict'
import { HoverText, useWords } from '../components/hover'
import { copyText, Empty, Icon, Modal, useAsync, useToast } from '../components/ui'
import { recordAnswer, recordMatch, recordTest } from '../lib/setstats'
import { SetOverview } from '../components/SetOverview'

const LEARNED = 2

// ---------------- список наборов ----------------
export function SetsPage() {
  const { data, loading } = useAsync(() => api<{ sets: CardSet[] }>('/sets'), [])
  const [q, setQ] = useState('')
  const sets = (data?.sets || []).filter((s) => !q || s.title.toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="page">
      <div className="page-head">
        <h1>Карточки</h1>
        <span className="grow" />
        {(data?.sets.length || 0) > 6 && <input className="input sm" placeholder="Найти набор…" value={q} onChange={(e) => setQ(e.target.value)} />}
        <Link className="btn primary" to="/cards/new">
          <Icon name="plus" /> Новый набор
        </Link>
      </div>
      {loading ? (
        <div className="empty">Загрузка…</div>
      ) : !data?.sets.length ? (
        <div className="panel">
          <Empty
            title="Наборов пока нет"
            text="Создайте набор вручную, вставьте список из Quizlet или Excel, или выберите слова в словаре и нажмите «Сделать карточки»."
            action={
              <Link className="btn primary" to="/cards/new">
                Создать набор
              </Link>
            }
          />
        </div>
      ) : (
        <div className="sets">
          {sets.map((s) => (
            <Link key={s.id} to={'/cards/' + s.id} className="panel set-tile">
              <h3>{s.title}</h3>
              <div className="muted small">
                {plural(s.count, 'карточка', 'карточки', 'карточек')} · {fmtDate(s.updated_at)}
              </div>
              {s.description && <div className="muted small" style={{ marginTop: 6 }}>{s.description}</div>}
              <div className="bar" title={`Выучено ${s.learned} из ${s.count}`}>
                <i style={{ width: s.count ? (s.learned / s.count) * 100 + '%' : 0 }} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------- разбор вставки (как в Quizlet) ----------------
function parseCards(text: string, termSep: string, cardSep: string): Card[] {
  const cs = cardSep === 'newline' ? /\r?\n/ : cardSep === ';' ? /;/ : new RegExp(escapeRe(cardSep))
  return text
    .split(cs)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      let parts: string[]
      if (termSep === 'tab') parts = l.split('\t')
      else if (termSep === ',') parts = l.split(/,(.*)/s)
      else if (termSep === 'dash') parts = l.split(/\s[-–—]\s|[–—](.*)/s)
      else parts = l.split(new RegExp(escapeRe(termSep) + '(.*)', 's'))
      parts = parts.filter((p) => p !== undefined && p !== '')
      return { term: (parts[0] || '').trim(), definition: (parts.slice(1).join(' ') || '').trim() }
    })
    .filter((c) => c.term || c.definition)
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function guessTermSep(text: string) {
  if (text.includes('\t')) return 'tab'
  if (/\s[-–—]\s|[–—]/.test(text)) return 'dash'
  return ','
}

// ---------------- редактор набора ----------------
export function SetEditPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [cards, setCards] = useState<Card[]>([])
  const [loaded, setLoaded] = useState(!id)
  const [importOpen, setImportOpen] = useState(false)
  const [pickOpen, setPickOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (id) {
      api<{ set: CardSet; cards: Card[] }>('/sets/' + id).then((r) => {
        setTitle(r.set.title)
        setDesc(r.set.description)
        setCards(r.cards.length ? r.cards : [{ term: '', definition: '' }])
        setLoaded(true)
      })
    } else {
      const draft = sessionStorage.getItem('draft-cards')
      sessionStorage.removeItem('draft-cards')
      const d: Card[] = draft ? JSON.parse(draft) : []
      setCards(d.length ? d : [{ term: '', definition: '' }, { term: '', definition: '' }, { term: '', definition: '' }])
    }
  }, [id])

  const upd = (i: number, patch: Partial<Card>) => setCards((l) => l.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const filled = cards.filter((c) => c.term.trim() || c.definition.trim())

  const save = async () => {
    if (!filled.length) return toast('Добавьте хотя бы одну карточку', true)
    if (filled.length > 400) return toast('В одном наборе не больше 400 карточек. Разделите его на два.', true)
    setSaving(true)
    try {
      const body = { title: title.trim() || 'Новый набор', description: desc, cards: filled }
      if (id) {
        await api('/sets/' + id, { method: 'PUT', body })
        nav('/cards/' + id)
      } else {
        const r = await api<{ id: number }>('/sets', { body })
        nav('/cards/' + r.id)
      }
      toast('Набор сохранён')
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setSaving(false)
    }
  }

  const autoTranslate = async () => {
    const next = [...cards]
    for (let i = 0; i < next.length; i++) {
      const c = next[i]
      if (c.term.trim() && !c.definition.trim() && isEnglish(c.term)) {
        const t = await translate(c.term)
        next[i] = { ...c, definition: t }
        setCards([...next])
      }
    }
  }

  if (!loaded) return <div className="page muted">Загрузка…</div>
  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <h1>{id ? 'Редактировать набор' : 'Новый набор'}</h1>
        <span className="grow" />
        <button className="btn primary" onClick={save} disabled={saving}>
          {saving ? 'Сохраняю…' : id ? 'Сохранить' : 'Создать'}
        </button>
      </div>
      <div className="panel pad stack">
        <input className="input" style={{ fontSize: 20, fontWeight: 600 }} placeholder="Название, например «Косичка — серия 1»" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!id} />
        <input className="input" placeholder="Описание (необязательно)" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <div className="row">
          <button className="btn" onClick={() => setImportOpen(true)}>
            <Icon name="upload" /> Вставить списком
          </button>
          <button className="btn" onClick={() => setPickOpen(true)}>
            <Icon name="book" /> Выбрать из словаря
          </button>
          <button className="btn" onClick={autoTranslate} title="Заполнить пустые определения переводом">
            <Icon name="wand" /> Перевести пустые
          </button>
          <span className="spacer" />
          <span className="muted small">{plural(filled.length, 'карточка', 'карточки', 'карточек')}</span>
        </div>
      </div>
      <div className="card-rows" style={{ marginTop: 14 }}>
        {cards.map((c, i) => (
          <div key={i} className="panel card-row">
            <div className="n">{i + 1}</div>
            <textarea
              className="textarea"
              rows={1}
              placeholder="Термин"
              value={c.term}
              onChange={(e) => upd(i, { term: e.target.value })}
              onPaste={(e) => {
                const t = e.clipboardData.getData('text')
                if (t.includes('\n')) {
                  e.preventDefault()
                  const parsed = parseCards(t, guessTermSep(t), 'newline')
                  setCards((l) => [...l.slice(0, i), ...parsed, ...l.slice(i + 1)].filter((x, j, arr) => x.term || x.definition || j === arr.length - 1))
                }
              }}
            />
            <textarea className="textarea" rows={1} placeholder="Определение / перевод" value={c.definition} onChange={(e) => upd(i, { definition: e.target.value })} />
            <div className="row" style={{ gap: 2, flexWrap: 'nowrap' }}>
              <button className="btn ghost icon" disabled={i === 0} onClick={() => setCards((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })} aria-label="Выше">
                ↑
              </button>
              <button className="btn ghost icon" disabled={i === cards.length - 1} onClick={() => setCards((l) => { const n = [...l]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return n })} aria-label="Ниже">
                ↓
              </button>
              <button className="btn ghost icon" onClick={() => setCards((l) => l.filter((_, j) => j !== i))} aria-label="Удалить карточку">
                <Icon name="trash" />
              </button>
            </div>
          </div>
        ))}
        <button className="btn" style={{ padding: 16 }} onClick={() => setCards((l) => [...l, { term: '', definition: '' }])}>
          <Icon name="plus" /> Добавить карточку
        </button>
      </div>
      {importOpen && <ImportCards onClose={() => setImportOpen(false)} onAdd={(list) => (setCards((l) => [...l.filter((c) => c.term || c.definition), ...list]), setImportOpen(false))} />}
      {pickOpen && (
        <PickWords
          exclude={new Set(cards.map((c) => c.term.toLowerCase()))}
          onClose={() => setPickOpen(false)}
          onAdd={(list) => (setCards((l) => [...l.filter((c) => c.term || c.definition), ...list]), setPickOpen(false))}
        />
      )}
    </div>
  )
}

function ImportCards({ onClose, onAdd }: { onClose: () => void; onAdd: (c: Card[]) => void }) {
  const [text, setText] = useState('')
  const [termSep, setTermSep] = useState('tab')
  const [custom, setCustom] = useState('')
  const [cardSep, setCardSep] = useState('newline')
  useEffect(() => {
    if (text) setTermSep(guessTermSep(text))
  }, [text.length > 0]) // eslint-disable-line
  const parsed = useMemo(() => parseCards(text, termSep === 'custom' ? custom || '\u0000' : termSep, cardSep), [text, termSep, custom, cardSep])
  return (
    <Modal
      title="Вставить карточки списком"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" disabled={!parsed.length} onClick={() => onAdd(parsed)}>
            Добавить {plural(parsed.length, 'карточку', 'карточки', 'карточек')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted small" style={{ margin: 0 }}>
          Скопируйте данные из Quizlet («Экспорт»), Excel, Google Таблиц или Word и вставьте сюда.
        </p>
        <textarea className="textarea" style={{ minHeight: 180 }} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder={'except for X\tне считая Х\nI feel bad for X\tмне жаль Х'} />
        <div className="row small">
          <span>Между термином и определением:</span>
          <div className="seg">
            {[
              ['tab', 'Табуляция'],
              [',', 'Запятая'],
              ['dash', 'Тире'],
              ['custom', 'Своё'],
            ].map(([k, l]) => (
              <button key={k} className={termSep === k ? 'on' : ''} onClick={() => setTermSep(k)}>
                {l}
              </button>
            ))}
          </div>
          {termSep === 'custom' && <input className="input sm" style={{ width: 80 }} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="=" />}
          <span>Между карточками:</span>
          <div className="seg">
            {[
              ['newline', 'Новая строка'],
              [';', 'Точка с запятой'],
            ].map(([k, l]) => (
              <button key={k} className={cardSep === k ? 'on' : ''} onClick={() => setCardSep(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        {parsed.length > 0 && (
          <div className="panel" style={{ maxHeight: 220, overflow: 'auto' }}>
            <table className="plain">
              <tbody>
                {parsed.slice(0, 200).map((c, i) => (
                  <tr key={i}>
                    <td style={{ width: 30 }} className="muted">
                      {i + 1}
                    </td>
                    <td>{c.term}</td>
                    <td>{c.definition}</td>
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

function PickWords({ exclude, onClose, onAdd }: { exclude: Set<string>; onClose: () => void; onAdd: (c: Card[]) => void }) {
  const { words } = useWords()
  const [q, setQ] = useState('')
  const [tag, setTag] = useState('')
  const [status, setStatus] = useState('')
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [reverse, setReverse] = useState(false)
  const tags = useMemo(() => Array.from(new Set(words.flatMap((w) => w.tags.split(',').map((t) => t.trim()).filter(Boolean)))).sort(), [words])
  const list = words.filter(
    (w) =>
      !exclude.has(w.word.toLowerCase()) &&
      (!q || `${w.word} ${w.translation}`.toLowerCase().includes(q.toLowerCase())) &&
      (!tag || w.tags.split(',').map((t) => t.trim()).includes(tag)) &&
      (status === '' || String(w.status) === status),
  )
  const allOn = list.length > 0 && list.every((w) => sel.has(w.id))
  return (
    <Modal
      title="Выбрать слова из словаря"
      onClose={onClose}
      wide
      footer={
        <>
          <label className="row small">
            <input type="checkbox" className="cbx" checked={reverse} onChange={(e) => setReverse(e.target.checked)} /> Русский на лицевой стороне
          </label>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            className="btn primary"
            disabled={!sel.size}
            onClick={() =>
              onAdd(
                words
                  .filter((w) => sel.has(w.id))
                  .map((w) => {
                    const back = w.translation || w.definition
                    return reverse ? { term: back, definition: w.word, word_id: w.id } : { term: w.word, definition: back, word_id: w.id }
                  }),
              )
            }
          >
            Добавить {sel.size ? plural(sel.size, 'слово', 'слова', 'слов') : ''}
          </button>
        </>
      }
    >
      <div className="row" style={{ marginBottom: 10 }}>
        <input className="input sm" style={{ flex: 1 }} placeholder="Поиск…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        {tags.length > 0 && (
          <select className="select sm" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Все теги</option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        <select className="select sm" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Любой статус</option>
          {STATUS.map((s, i) => (
            <option key={i} value={i}>
              {s}
            </option>
          ))}
        </select>
        <button className="btn sm" onClick={() => setSel(allOn ? new Set() : new Set([...sel, ...list.map((w) => w.id)]))}>
          {allOn ? 'Снять все' : 'Выбрать все'}
        </button>
      </div>
      <div className="panel" style={{ maxHeight: '50vh', overflow: 'auto' }}>
        {list.length === 0 ? (
          <div className="empty">Подходящих слов нет</div>
        ) : (
          <table className="words">
            <tbody>
              {list.map((w) => (
                <tr key={w.id} className={sel.has(w.id) ? 'sel' : ''} onClick={() => setSel((s) => { const n = new Set(s); n.has(w.id) ? n.delete(w.id) : n.add(w.id); return n })} style={{ cursor: 'pointer' }}>
                  <td className="cb">
                    <input type="checkbox" className="cbx" readOnly checked={sel.has(w.id)} />
                  </td>
                  <td className="w">{w.word}</td>
                  <td>{w.translation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  )
}

// ---------------- изучение ----------------
type Mode = 'flash' | 'learn' | 'test' | 'match'
const MODES: [Mode, string][] = [
  ['flash', 'Листать'],
  ['learn', 'Заучивание'],
  ['test', 'Тест'],
  ['match', 'Подбор'],
]

function shuffle<T>(a: T[]): T[] {
  const r = [...a]
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[r[i], r[j]] = [r[j], r[i]]
  }
  return r
}

const speakIfEn = (t: string): boolean => {
  if (!isEnglish(t)) return false
  speak(t)
  return true
}

export function SetStudyPage() {
  const { id, mode = 'flash' } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const { data, error, setData } = useAsync(() => api<{ set: CardSet; cards: (Card & { id: number })[] }>('/sets/' + id), [id])
  const [swap, setSwap] = useState(() => localStorage.getItem('swap-' + id) === '1')
  const [starredOnly, setStarredOnly] = useState(false)
  useEffect(() => localStorage.setItem('swap-' + id, swap ? '1' : '0'), [swap, id])

  const cards = useMemo(() => {
    const l = (data?.cards || []).filter((c) => !starredOnly || c.starred)
    return swap ? l.map((c) => ({ ...c, term: c.definition, definition: c.term })) : l
  }, [data, swap, starredOnly])

  const saveProgress = useCallback(
    (updates: { id: number; progress?: number; starred?: number }[]) => {
      if (!data) return
      setData({ ...data, cards: data.cards.map((c) => { const u = updates.find((x) => x.id === c.id); return u ? { ...c, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined)) } : c }) })
      api('/cards/progress', { body: { updates } }).catch((e) => toast(e.message, true))
    },
    [data, setData, toast],
  )

  if (error) return <div className="page err">{error}</div>
  if (!data) return <div className="page muted">Загрузка…</div>
  const del = async () => {
    if (!confirm(`Удалить набор «${data.set.title}»?`)) return
    await api('/sets/' + id, { method: 'DELETE' })
    nav('/cards')
  }
  const learned = data.cards.filter((c) => (c.progress || 0) >= LEARNED).length

  return (
    <div className="page">
      <Link to="/cards" className="crumb">
        <Icon name="left" /> Все наборы
      </Link>
      <div className="page-head">
        <h1>{data.set.title}</h1>
        <span className="muted">
          {plural(data.cards.length, 'карточка', 'карточки', 'карточек')}, выучено {learned}
        </span>
        <span className="grow" />
        <button className="btn ghost" onClick={async () => (await copyText(data.cards.map((c) => `${c.term}\t${c.definition}`).join('\n'))) && toast('Набор скопирован: можно вставить в Quizlet или Excel')} title="Скопировать весь набор, чтобы вставить в Quizlet или Excel">
          <Icon name="copy" /> Скопировать
        </button>
        <Link className="btn" to={`/cards/${id}/edit`}>
          <Icon name="edit" /> Изменить
        </Link>
        <button className="btn ghost danger" onClick={del}>
          <Icon name="trash" /> Удалить
        </button>
      </div>
      {mode === 'flash' && data.cards.length > 0 && <SetOverview setId={id!} cards={data.cards} />}
      <div className="modes">
        <span className="modes-label">Как учить:</span>
        {MODES.map(([m, l]) => (
          <Link key={m} to={`/cards/${id}/${m}`}>
            <span className={'btn' + (mode === m ? ' on' : '')}>{l}</span>
          </Link>
        ))}
        <span className="spacer" />
        <button className={'btn sm' + (swap ? ' marker' : '')} onClick={() => setSwap(!swap)} title="Поменять стороны">
          <Icon name="rotate" /> {swap ? 'Сначала определение' : 'Сначала термин'}
        </button>
        <button className={'btn sm' + (starredOnly ? ' marker' : '')} onClick={() => setStarredOnly(!starredOnly)} disabled={!data.cards.some((c) => c.starred)}>
          <Icon name="star" /> Только отмеченные
        </button>
      </div>
      {cards.length === 0 ? (
        <Empty title="В наборе нет карточек" action={<Link className="btn primary" to={`/cards/${id}/edit`}>Добавить</Link>} />
      ) : mode === 'learn' ? (
        <Learn key={String(swap) + starredOnly} setId={id} cards={cards} save={saveProgress} />
      ) : mode === 'test' ? (
        <Test key={String(swap) + starredOnly} setId={id} cards={cards} />
      ) : mode === 'match' ? (
        <Match key={String(swap) + starredOnly} setId={id} cards={cards} />
      ) : (
        <Flash key={String(swap) + starredOnly} setId={id} cards={cards} save={saveProgress} />
      )}
      {mode === 'flash' && (
        <div className="panel" style={{ marginTop: 32 }}>
          <table className="words">
            <tbody>
              {data.cards.map((c) => (
                <tr key={c.id}>
                  <td className="w" style={{ width: '40%' }}>
                    <HoverText text={c.term} />{' '}
                    {isEnglish(c.term) && (
                      <button className="speak" onClick={() => speak(c.term)} aria-label="Произнести">
                        <Icon name="sound" />
                      </button>
                    )}
                  </td>
                  <td>{c.definition}</td>
                  <td style={{ width: 90 }} className="muted small">
                    {(c.progress || 0) >= LEARNED ? 'выучено' : (c.progress || 0) > 0 ? 'учу' : ''}
                  </td>
                  <td style={{ width: 40 }}>
                    <button className={'star' + (c.starred ? ' on' : '')} onClick={() => saveProgress([{ id: c.id, starred: c.starred ? 0 : 1 }])} aria-label="Отметить">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" />
                      </svg>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

type SC = Card & { id: number }
type Save = (u: { id: number; progress?: number; starred?: number }[]) => void
type SP = { cards: SC[]; setId?: string }

function Flash({ cards, save, setId }: SP & { save: Save }) {
  const [order, setOrder] = useState(cards)
  const [i, setI] = useState(0)
  const [flip, setFlip] = useState(false)
  const [known, setKnown] = useState<Set<number>>(new Set())
  const [unknown, setUnknown] = useState<Set<number>>(new Set())
  const [sortMode, setSortMode] = useState(false)
  const done = i >= order.length
  const c = order[Math.min(i, order.length - 1)]

  const go = (d: number) => {
    setFlip(false)
    setI((x) => Math.max(0, Math.min(order.length, x + d)))
  }
  const mark = (ok: boolean) => {
    ;(ok ? setKnown : setUnknown)((s) => new Set(s).add(c.id))
    ;(ok ? setUnknown : setKnown)((s) => { const n = new Set(s); n.delete(c.id); return n })
    if (ok) save([{ id: c.id, progress: Math.max(c.progress || 0, LEARNED) }])
    recordAnswer(setId, c.id, ok, 'flash')
    go(1)
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return
      if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') (e.preventDefault(), setFlip((f) => !f))
      else if (e.key === 'ArrowRight') sortMode && !done ? mark(true) : go(1)
      else if (e.key === 'ArrowLeft') sortMode && !done ? mark(false) : go(-1)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  if (done)
    return (
      <div className="flash-wrap panel pad" style={{ textAlign: 'center' }}>
        <h2 className="en" style={{ fontSize: 28, margin: '10px 0' }}>Круг пройден</h2>
        {sortMode && (
          <p className="muted">
            Знаю: {known.size}. Ещё учу: {unknown.size}.
          </p>
        )}
        <div className="row" style={{ justifyContent: 'center' }}>
          {sortMode && unknown.size > 0 && (
            <button className="btn primary" onClick={() => (setOrder(order.filter((x) => unknown.has(x.id))), setI(0), setKnown(new Set()), setUnknown(new Set()))}>
              Повторить {plural(unknown.size, 'карточку', 'карточки', 'карточек')}, которые ещё учу
            </button>
          )}
          <button className="btn" onClick={() => (setOrder(cards), setI(0), setKnown(new Set()), setUnknown(new Set()))}>
            Начать заново
          </button>
        </div>
      </div>
    )

  return (
    <div className="flash-wrap">
      <div className="progress-strip">
        {sortMode && (
          <>
            <span style={{ color: 'var(--red)' }}>Ещё учу: {unknown.size}</span>
            <span style={{ color: 'var(--green)' }}>Знаю: {known.size}</span>
          </>
        )}
      </div>
      <div className={'flash' + (flip ? ' flipped' : '')} onClick={() => setFlip(!flip)} role="button" tabIndex={0} aria-label="Перевернуть карточку">
        <div className="face">
          <span className="corner">Термин</span>
          {c.term}
        </div>
        <div className="face back">
          <span className="corner">Определение</span>
          {c.definition}
        </div>
      </div>
      <div className="flash-ctrl">
        {sortMode ? (
          <>
            <button className="btn" style={{ color: 'var(--red)' }} onClick={() => mark(false)}>
              ← Ещё учу
            </button>
            <span className="num">
              {i + 1} / {order.length}
            </span>
            <button className="btn" style={{ color: 'var(--green)' }} onClick={() => mark(true)}>
              Знаю →
            </button>
          </>
        ) : (
          <>
            <button className="btn icon" onClick={() => go(-1)} disabled={i === 0} aria-label="Назад">
              <Icon name="left" />
            </button>
            <span className="num">
              {i + 1} / {order.length}
            </span>
            <button className="btn icon" onClick={() => go(1)} aria-label="Вперёд">
              <Icon name="right" />
            </button>
          </>
        )}
      </div>
      <div className="flash-ctrl" style={{ marginTop: 10 }}>
        <button className="btn sm ghost" onClick={() => { if (!speakIfEn(flip ? c.definition : c.term)) speak(c.term) }}>
          <Icon name="sound" /> Озвучить
        </button>
        <button className="btn sm ghost" onClick={() => (setOrder(shuffle(order)), setI(0), setFlip(false))}>
          <Icon name="shuffle" /> Перемешать
        </button>
        <button className={'btn sm' + (sortMode ? ' marker' : ' ghost')} onClick={() => setSortMode(!sortMode)}>
          <Icon name="check" /> Отслеживать «знаю / учу»
        </button>
        <button className={'btn sm ghost'} onClick={() => save([{ id: c.id, starred: c.starred ? 0 : 1 }])}>
          <Icon name="star" /> {c.starred ? 'Снять отметку' : 'Отметить'}
        </button>
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>
        Пробел — перевернуть, стрелки ← → — листать.
      </p>
    </div>
  )
}

// --- проверка письменного ответа ---
function normAns(s: string) {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\(.*?\)/g, '')
    .replace(/[.,!?;:"«»'’`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}
export function checkAnswer(given: string, correct: string): 'ok' | 'typo' | 'no' {
  const g = normAns(given)
  if (!g) return 'no'
  const variants = [correct, ...correct.split(/[,;/]|\s+или\s+/)].map(normAns).filter(Boolean)
  if (variants.includes(g)) return 'ok'
  if (variants.some((v) => v.length > 4 && lev(v, g) <= (v.length > 9 ? 2 : 1))) return 'typo'
  return 'no'
}

function Learn({ cards, save, setId }: SP & { save: Save }) {
  const [prog, setProg] = useState<Record<number, number>>(() => Object.fromEntries(cards.map((c) => [c.id, Math.min(c.progress || 0, LEARNED)])))
  const pool = cards.filter((c) => prog[c.id] < LEARNED)
  const [cur, setCur] = useState<SC | null>(null)
  const [answer, setAnswer] = useState<{ picked: string; ok: boolean; typo?: boolean } | null>(null)
  const [typed, setTyped] = useState('')
  const last = useRef<number | null>(null)
  const inp = useRef<HTMLInputElement>(null)

  const pick = useCallback(() => {
    const p = cards.filter((c) => prog[c.id] < LEARNED)
    if (!p.length) return setCur(null)
    // берём одну из первых 7 невыученных, не повторяя предыдущую
    const win = p.slice(0, 7)
    const cand = win.length > 1 ? win.filter((c) => c.id !== last.current) : win
    const n = cand[Math.floor(Math.random() * cand.length)]
    last.current = n.id
    setCur(n)
    setAnswer(null)
    setTyped('')
  }, [cards, prog])

  useEffect(() => {
    if (!cur) pick()
  }, []) // eslint-disable-line

  useEffect(() => {
    if (cur && prog[cur.id] >= 1 && !answer) setTimeout(() => inp.current?.focus(), 30)
  }, [cur, answer, prog])

  const options = useMemo(() => {
    if (!cur) return []
    const others = shuffle(cards.filter((c) => c.id !== cur.id && c.definition !== cur.definition)).slice(0, 3)
    return shuffle([cur, ...others]).map((c) => c.definition)
  }, [cur, cards])

  const result = (ok: boolean, picked: string, typo = false) => {
    if (!cur) return
    const next = ok ? prog[cur.id] + 1 : 0
    setProg((p) => ({ ...p, [cur.id]: next }))
    save([{ id: cur.id, progress: next }])
    recordAnswer(setId, cur.id, ok, 'learn')
    setAnswer({ picked, ok, typo })
  }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!cur) return
      if (answer && (e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).tagName !== 'INPUT') {
        e.preventDefault()
        pick()
      } else if (!answer && prog[cur.id] === 0 && /^[1-4]$/.test(e.key) && options[Number(e.key) - 1]) {
        const o = options[Number(e.key) - 1]
        result(o === cur.definition, o)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const counts = {
    no: cards.filter((c) => prog[c.id] === 0).length,
    mid: cards.filter((c) => prog[c.id] > 0 && prog[c.id] < LEARNED).length,
    done: cards.filter((c) => prog[c.id] >= LEARNED).length,
  }

  if (!pool.length || !cur)
    return (
      <div className="learn-q panel pad" style={{ textAlign: 'center' }}>
        <h2 className="en" style={{ fontSize: 28 }}>Все карточки выучены</h2>
        <p className="muted">Отличная работа. Можно пройти тест или начать заучивание заново.</p>
        <button
          className="btn primary"
          onClick={() => {
            const reset = Object.fromEntries(cards.map((c) => [c.id, 0]))
            setProg(reset)
            save(cards.slice(0, 40).map((c) => ({ id: c.id, progress: 0 })))
            for (let i = 40; i < cards.length; i += 40) save(cards.slice(i, i + 40).map((c) => ({ id: c.id, progress: 0 })))
            setTimeout(pick, 0)
          }}
        >
          Начать заново
        </button>
      </div>
    )

  return (
    <div className="learn-q">
      <div className="progress-strip">
        <span>Не изучено: {counts.no}</span>
        <span style={{ color: '#a07800' }}>Изучаю: {counts.mid}</span>
        <span style={{ color: 'var(--green)' }}>Выучено: {counts.done}</span>
      </div>
      <div className="bar" style={{ marginBottom: 18 }}>
        <i style={{ width: (counts.done / cards.length) * 100 + '%' }} />
      </div>
      <div className="panel">
        <div className="prompt">
          {cur.term}{' '}
          {isEnglish(cur.term) && (
            <button className="speak" onClick={() => speak(cur.term)} aria-label="Произнести">
              <Icon name="sound" />
            </button>
          )}
        </div>
        <div style={{ padding: '0 28px 28px' }}>
          {prog[cur.id] === 0 && !answer ? (
            <>
              <div className="muted small" style={{ marginBottom: 8 }}>Выберите правильный ответ</div>
              <div className="options">
                {options.map((o, k) => (
                  <button key={k} className="opt" onClick={() => result(o === cur.definition, o)}>
                    <kbd>{k + 1}</kbd>
                    {o}
                  </button>
                ))}
              </div>
            </>
          ) : !answer ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const r = checkAnswer(typed, cur.definition)
                result(r !== 'no', '__typed', r === 'typo')
              }}
            >
              <div className="muted small" style={{ marginBottom: 8 }}>Напишите ответ</div>
              <div className="row">
                <input ref={inp} className="input" style={{ flex: 1, fontSize: 18 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Ваш ответ" />
                <button className="btn primary">Ответить</button>
                <button type="button" className="btn ghost" onClick={() => result(false, '__typed')}>
                  Не знаю
                </button>
              </div>
            </form>
          ) : (
            <div className="stack">
              {answer.picked === '__typed' ? (
                <>
                  <div className={'opt ' + (answer.ok ? 'right' : 'wrong')}>{answer.ok ? (answer.typo ? `Почти! С опечаткой засчитано: ${typed}` : 'Верно!') : typed ? `Ваш ответ: ${typed}` : 'Пропущено'}</div>
                  {(!answer.ok || answer.typo) && <div className="opt right">Правильно: {cur.definition}</div>}
                </>
              ) : (
                <div className="options">
                  {options.map((o, k) => (
                    <div key={k} className={'opt' + (o === cur.definition ? ' right' : o === answer.picked ? ' wrong' : '')}>
                      {o}
                    </div>
                  ))}
                </div>
              )}
              <div className="row">
                {!answer.ok && answer.picked === '__typed' && typed && (
                  <button
                    className="btn ghost"
                    onClick={() => {
                      const next = (cards.find((c) => c.id === cur.id)?.progress || 1) + 1
                      setProg((p) => ({ ...p, [cur.id]: Math.max(next, 2) }))
                      save([{ id: cur.id, progress: 2 }])
                      pick()
                    }}
                  >
                    Я ответил правильно
                  </button>
                )}
                <span className="spacer" />
                <button className="btn primary" onClick={pick} autoFocus>
                  Дальше (Enter)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

type TQ = { kind: 'mc' | 'tf' | 'write'; card: SC; options?: string[]; shown?: string }
function Test({ cards, setId }: SP) {
  const [count, setCount] = useState(Math.min(20, cards.length))
  const [kinds, setKinds] = useState({ mc: true, tf: true, write: true })
  const [qs, setQs] = useState<TQ[] | null>(null)
  const [ans, setAns] = useState<Record<number, string>>({})
  const [done, setDone] = useState(false)

  const start = () => {
    const ks = (Object.keys(kinds) as TQ['kind'][]).filter((k) => kinds[k])
    if (!ks.length) return
    const chosen = shuffle(cards).slice(0, count)
    setQs(
      chosen.map((card, i) => {
        const kind = cards.length < 4 && ks.includes('write') ? 'write' : ks[i % ks.length]
        if (kind === 'mc') return { kind, card, options: shuffle([card.definition, ...shuffle(cards.filter((c) => c.id !== card.id && c.definition !== card.definition)).slice(0, 3).map((c) => c.definition)]) }
        if (kind === 'tf') {
          const truth = Math.random() < 0.5 || cards.length < 2
          const other = shuffle(cards.filter((c) => c.id !== card.id && c.definition !== card.definition))[0]
          return { kind, card, shown: truth || !other ? card.definition : other.definition }
        }
        return { kind, card }
      }),
    )
    setAns({})
    setDone(false)
  }

  if (!qs)
    return (
      <div className="learn-q panel pad stack">
        <h2 className="en" style={{ margin: 0 }}>Настройки теста</h2>
        <label className="field">
          Количество вопросов (из {cards.length})
          <input className="input" type="number" min={1} max={cards.length} value={count} onChange={(e) => setCount(Math.max(1, Math.min(cards.length, Number(e.target.value))))} style={{ maxWidth: 120 }} />
        </label>
        <div className="row">
          {(
            [
              ['mc', 'С вариантами ответа'],
              ['tf', 'Верно / неверно'],
              ['write', 'Письменные'],
            ] as const
          ).map(([k, l]) => (
            <label key={k} className="row small">
              <input type="checkbox" className="cbx" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} /> {l}
            </label>
          ))}
        </div>
        <div>
          <button className="btn primary" onClick={start}>
            Начать тест
          </button>
        </div>
      </div>
    )

  const correct = (q: TQ, i: number) => {
    const a = ans[i] || ''
    if (q.kind === 'mc') return a === q.card.definition
    if (q.kind === 'tf') return (a === 'true') === (q.shown === q.card.definition)
    return checkAnswer(a, q.card.definition) !== 'no'
  }
  const score = done ? qs.filter(correct).length : 0

  return (
    <div className="learn-q stack">
      {done && (
        <div className="panel pad" style={{ textAlign: 'center' }}>
          <div className="en" style={{ fontSize: 44, fontWeight: 700 }}>
            {Math.round((score / qs.length) * 100)}%
          </div>
          <div className="muted">
            Правильно {score} из {qs.length}
          </div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 10 }}>
            <button className="btn primary" onClick={start}>
              Новый тест
            </button>
            <button className="btn" onClick={() => setQs(null)}>
              Настройки
            </button>
          </div>
        </div>
      )}
      {qs.map((q, i) => (
        <div key={i} className="panel" style={done ? { borderColor: correct(q, i) ? 'var(--green)' : 'var(--red)' } : undefined}>
          <div className="row muted small" style={{ padding: '14px 28px 0' }}>
            <span>
              {i + 1} из {qs.length}
            </span>
          </div>
          <div className="prompt" style={{ paddingTop: 8 }}>{q.card.term}</div>
          <div style={{ padding: '0 28px 24px' }}>
            {q.kind === 'mc' && (
              <div className="options">
                {q.options!.map((o, k) => (
                  <button
                    key={k}
                    className={'opt' + (done ? (o === q.card.definition ? ' right' : ans[i] === o ? ' wrong' : '') : ans[i] === o ? ' right' : '')}
                    style={!done && ans[i] === o ? { background: 'var(--marker-soft)', borderColor: 'var(--ink)' } : undefined}
                    onClick={() => !done && setAns({ ...ans, [i]: o })}
                  >
                    {o}
                  </button>
                ))}
              </div>
            )}
            {q.kind === 'tf' && (
              <>
                <div style={{ fontSize: 18, marginBottom: 10 }}>
                  <span className="muted small">Это значит: </span>
                  <b>{q.shown}</b>?
                </div>
                <div className="options">
                  {[
                    ['true', 'Верно'],
                    ['false', 'Неверно'],
                  ].map(([v, l]) => (
                    <button key={v} className="opt" style={ans[i] === v ? { background: 'var(--marker-soft)', borderColor: 'var(--ink)' } : undefined} onClick={() => !done && setAns({ ...ans, [i]: v })}>
                      {l}
                    </button>
                  ))}
                </div>
                {done && !correct(q, i) && <div className="opt right" style={{ marginTop: 8 }}>Правильно: {q.card.definition}</div>}
              </>
            )}
            {q.kind === 'write' && (
              <>
                <input className="input" style={{ fontSize: 17 }} placeholder="Ваш ответ" value={ans[i] || ''} readOnly={done} onChange={(e) => setAns({ ...ans, [i]: e.target.value })} />
                {done && !correct(q, i) && <div className="opt right" style={{ marginTop: 8 }}>Правильно: {q.card.definition}</div>}
              </>
            )}
          </div>
        </div>
      ))}
      {!done && (
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn primary" style={{ padding: '12px 28px' }} onClick={() => { setDone(true); qs.forEach((q, i) => recordAnswer(setId, q.card.id, correct(q, i), 'test')); recordTest(setId, Math.round((qs.filter(correct).length / qs.length) * 100)); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
            Проверить ответы
          </button>
        </div>
      )}
    </div>
  )
}

function Match({ cards, setId }: SP) {
  type Tile = { key: string; id: number; text: string }
  const make = () => {
    const pick = shuffle(cards).slice(0, 6)
    return shuffle(pick.flatMap((c): Tile[] => [{ key: c.id + 't', id: c.id, text: c.term }, { key: c.id + 'd', id: c.id, text: c.definition }]))
  }
  const [tiles, setTiles] = useState<Tile[]>(make)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<Tile | null>(null)
  const [bad, setBad] = useState<string[]>([])
  const [mistakes, setMistakes] = useState(0)
  const finished = gone.size === tiles.length
  const pairs = tiles.length / 2

  const click = (t: Tile) => {
    if (gone.has(t.key)) return
    if (!sel) return setSel(t)
    if (sel.key === t.key) return setSel(null)
    if (sel.id === t.id) {
      setGone((g) => { const n = new Set(g).add(t.key).add(sel.key); if (n.size === tiles.length) recordMatch(setId); return n })
      setSel(null)
    } else {
      setBad([sel.key, t.key])
      setMistakes((m) => m + 1)
      setSel(null)
      setTimeout(() => setBad([]), 400)
    }
  }
  const restart = () => (setTiles(make()), setGone(new Set()), setSel(null), setMistakes(0))

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <span className="muted">Найдено пар: {gone.size / 2} из {pairs}</span>
        <span className="spacer" />
        <button className="btn sm" onClick={restart}>
          Другие слова
        </button>
      </div>
      {finished ? (
        <div className="panel pad" style={{ textAlign: 'center' }}>
          <h2>Все пары найдены</h2>
          <p className="muted">{mistakes === 0 ? 'Без единой ошибки.' : `Ошибок: ${mistakes}.`}</p>
          <button className="btn primary" onClick={restart}>
            Ещё раз
          </button>
        </div>
      ) : (
        <div className="match-grid">
          {tiles.map((t) => (
            <button key={t.key} className={'match-tile' + (gone.has(t.key) ? ' gone' : '') + (sel?.key === t.key ? ' on' : '') + (bad.includes(t.key) ? ' bad' : '')} onClick={() => click(t)}>
              {t.text}
            </button>
          ))}
        </div>
      )}
      <p className="muted small">Нажмите на слово, затем на его перевод. Спешить не нужно.</p>
    </div>
  )
}
