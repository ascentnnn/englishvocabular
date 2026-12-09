import { useEffect, useMemo, useRef, useState } from 'react'
import { api, POS_RU } from '../lib/api'
import { Highlight } from './ui'

type R = {
  words: any[]
  sets: any[]
  cards: any[]
  rules: any[]
  films: any[]
  folders: any[]
}

export function SearchPalette({ onClose, onGo }: { onClose: () => void; onGo: (path: string) => void }) {
  const [q, setQ] = useState('')
  const [r, setR] = useState<R | null>(null)
  const [busy, setBusy] = useState(false)
  const [cur, setCur] = useState(0)
  const inp = useRef<HTMLInputElement>(null)

  useEffect(() => inp.current?.focus(), [])
  useEffect(() => {
    if (!q.trim()) {
      setR(null)
      return
    }
    setBusy(true)
    const t = setTimeout(() => {
      api<R>('/search?q=' + encodeURIComponent(q.trim()))
        .then((x) => (setR(x), setCur(0)))
        .catch(() => setR(null))
        .finally(() => setBusy(false))
    }, 180)
    return () => clearTimeout(t)
  }, [q])

  const items = useMemo(() => {
    if (!r) return []
    const out: { group: string; title: string; sub?: string; path: string; en?: boolean }[] = []
    for (const w of r.words) out.push({ group: 'Словарь', title: w.word, sub: [w.transcription_uk, w.translation, POS_RU[w.pos] || w.pos, w.level].filter(Boolean).join('  '), path: '/words?focus=' + w.id, en: true })
    for (const s of r.sets) out.push({ group: 'Наборы карточек', title: s.title, sub: s.description, path: '/cards/' + s.id })
    for (const k of r.cards) out.push({ group: 'Карточки', title: k.term, sub: `${k.definition} — набор «${k.set_title}»`, path: '/cards/' + k.set_id })
    for (const x of r.rules) out.push({ group: 'Правила', title: x.title, sub: x.snippet, path: '/rules/' + x.id })
    for (const f of r.films) out.push({ group: 'Фильмы и презентации', title: f.title, sub: f.snippet, path: '/films/' + f.id + '?q=' + encodeURIComponent(q.trim()) })
    for (const f of r.folders) out.push({ group: 'Папки', title: f.name, sub: f.kind === 'films' ? 'Папка в «Фильмах»' : 'Папка в «Правилах»', path: (f.kind === 'films' ? '/films' : '/rules') + '?folder=' + f.id })
    return out
  }, [r, q])

  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setCur((c) => Math.min(items.length - 1, c + 1)))
    else if (e.key === 'ArrowUp') (e.preventDefault(), setCur((c) => Math.max(0, c - 1)))
    else if (e.key === 'Enter' && items[cur]) onGo(items[cur].path)
    else if (e.key === 'Escape') onClose()
  }

  let lastGroup = ''
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-label="Поиск">
        <input ref={inp} className="q" placeholder="Что ищем? Слово, перевод, правило, фраза со слайда…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} />
        <div className="res">
          {!q && <div className="muted small" style={{ padding: 12 }}>Поиск идёт сразу по словарю, карточкам, правилам, папкам и тексту слайдов. Стрелки ↑↓ и Enter — перейти.</div>}
          {q && busy && !r && <div className="muted small" style={{ padding: 12 }}>Ищу…</div>}
          {r && !items.length && <div className="muted" style={{ padding: 12 }}>Ничего не нашлось по запросу «{q}».</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="grp">{it.group}</div> : null
            lastGroup = it.group
            return (
              <div key={i}>
                {head}
                <button className={'item' + (i === cur ? ' on' : '')} onMouseEnter={() => setCur(i)} onClick={() => onGo(it.path)}>
                  <div className={'t' + (it.en ? ' en' : '')}>
                    <Highlight text={it.title} q={q.trim()} />
                  </div>
                  {it.sub && (
                    <div className="s">
                      <Highlight text={it.sub} q={q.trim()} />
                    </div>
                  )}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
