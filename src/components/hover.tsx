import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, POS_RU, type Word } from '../lib/api'
import { dictLinks, lookup, speak, translate, type Lookup } from '../lib/dict'
import { isDe } from '../lib/lang'
import { Article } from './Article'
import { Icon, useToast } from './ui'

// ---------- общий список слов пользователя ----------
type WordsCtx = { words: Word[]; loaded: boolean; reload: () => Promise<void>; setWords: (f: (w: Word[]) => Word[]) => void }
const Ctx = createContext<WordsCtx>({ words: [], loaded: false, reload: async () => {}, setWords: () => {} })
export const useWords = () => useContext(Ctx)

export function WordsProvider({ children }: { children: ReactNode }) {
  const [words, set] = useState<Word[]>([])
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    const r = await api<{ words: Word[] }>('/words')
    set(r.words)
    setLoaded(true)
  }, [])
  useEffect(() => {
    reload().catch(() => setLoaded(true))
  }, [reload])
  const setWords = useCallback((f: (w: Word[]) => Word[]) => set(f), [])
  const v = useMemo(() => ({ words, loaded, reload, setWords }), [words, loaded, reload, setWords])
  return (
    <Ctx.Provider value={v}>
      {children}
      <HoverLayer />
    </Ctx.Provider>
  )
}

// ---------- всплывающая подсказка при наведении на английское слово ----------
type PopState = { word: string; x: number; y: number; below: boolean } | null

function HoverLayer() {
  const { words, setWords } = useWords()
  const [pop, setPop] = useState<PopState>(null)
  const timer = useRef<number>()
  const hideTimer = useRef<number>()
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.('[data-hw]') as HTMLElement | null
      if (popRef.current && popRef.current.contains(e.target as Node)) {
        clearTimeout(hideTimer.current)
        return
      }
      if (!el) {
        clearTimeout(timer.current)
        clearTimeout(hideTimer.current)
        hideTimer.current = window.setTimeout(() => setPop(null), 250)
        return
      }
      clearTimeout(hideTimer.current)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        const r = el.getBoundingClientRect()
        const below = r.top < window.innerHeight / 2
        setPop({ word: el.dataset.hw!, x: Math.min(Math.max(8, r.left), window.innerWidth - 350), y: below ? r.bottom + 6 : r.top - 6, below })
      }, 380)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPop(null)
    document.addEventListener('mouseover', over)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', () => setPop(null), { passive: true })
    return () => {
      document.removeEventListener('mouseover', over)
      document.removeEventListener('keydown', key)
    }
  }, [])

  if (!pop) return null
  const pw = pop.word.toLowerCase().replace(/^(der|die|das)\s+/, '')
  const own = words.find((w) => w.word.toLowerCase() === pop.word.toLowerCase() || w.word.toLowerCase() === pw)
  return (
    <div
      ref={popRef}
      className="pop"
      style={pop.below ? { left: pop.x, top: pop.y } : { left: pop.x, bottom: window.innerHeight - pop.y }}
      onMouseLeave={() => (hideTimer.current = window.setTimeout(() => setPop(null), 250))}
    >
      <PopContent word={pop.word} own={own} onAdded={(w) => setWords((l) => [w, ...l])} />
    </div>
  )
}

function PopContent({ word, own, onAdded }: { word: string; own?: Word; onAdded: (w: Word) => void }) {
  const [info, setInfo] = useState<Lookup | null>(null)
  const [tr, setTr] = useState('')
  const [adding, setAdding] = useState(false)
  const toast = useToast()
  useEffect(() => {
    let alive = true
    setInfo(null)
    lookup(word).then((r) => alive && setInfo(r))
    if (!own?.translation) translate(word).then((t) => alive && setTr(t))
    return () => {
      alive = false
    }
  }, [word, own?.translation])

  const ipaUk = own?.transcription_uk || info?.transcription_uk
  const ipaUs = own?.transcription_us || info?.transcription_us
  const add = async () => {
    setAdding(true)
    try {
      const body = {
        word: info?.canonical || word,
        gender: info?.gender || '',
        plural: info?.plural || '',
        translation: tr,
        transcription_uk: info?.transcription_uk || '',
        transcription_us: info?.transcription_us || '',
        audio_uk: info?.audio_uk || '',
        audio_us: info?.audio_us || '',
        pos: info?.pos || '',
        level: info?.level || '',
        definition: info?.definition || '',
        example: info?.example || '',
      }
      const r = await api<{ words: Word[] }>('/words', { body })
      onAdded(r.words[0])
      toast(`«${info?.canonical || word}» добавлено в словарь`)
    } catch (e: any) {
      toast(e.message, true)
    } finally {
      setAdding(false)
    }
  }

  return (
    <>
      <div className="row" style={{ alignItems: 'baseline' }}>
        <span className="pw">
          <Article g={own?.gender || info?.gender} />
          {own?.word || info?.canonical || word}
        </span>
        {(own?.level || info?.level) && <span className={`chip lv lv-${own?.level || info?.level}`}>{own?.level || info?.level}</span>}
        {(own?.pos || info?.pos) && <span className="muted small">{POS_RU[own?.pos || info?.pos || ''] || own?.pos || info?.pos}</span>}
      </div>
      {isDe() ? (
        <div className="pron">
          <button onClick={() => speak(own?.word || info?.canonical || word, own?.audio_uk || info?.audio_uk, 'de')} title="Произношение">
            <Icon name="sound" /> <span className="ipa">{ipaUk || 'Послушать'}</span>
          </button>
          {(own?.plural || info?.plural) && <span className="muted small" style={{ alignSelf: 'center' }}>{own?.plural || info?.plural}</span>}
        </div>
      ) : (
      <div className="pron">
        <button onClick={() => speak(word, own?.audio_uk || info?.audio_uk, 'uk')} title="Британское произношение">
          <Icon name="sound" /> UK <span className="ipa">{ipaUk || ''}</span>
        </button>
        <button onClick={() => speak(word, own?.audio_us || info?.audio_us, 'us')} title="Американское произношение">
          <Icon name="sound" /> US <span className="ipa">{ipaUs || ''}</span>
        </button>
      </div>
      )}
      {(own?.translation || tr) && <div style={{ fontWeight: 600 }}>{own?.translation || tr}</div>}
      {!info && <div className="muted small">Ищу определение…</div>}
      {info && !info.found && !own?.definition && <div className="muted small">В бесплатном словаре определения нет. Посмотрите по ссылкам ниже.</div>}
      {own?.definition && <div className="mean">{own.definition}</div>}
      {!own?.definition &&
        info?.meanings.slice(0, 2).map((m, i) => (
          <div className="mean" key={i}>
            <i>{POS_RU[m.pos] || m.pos}</i> {m.defs[0]?.definition}
            {m.defs.find((d) => d.example) && <div className="ex">“{m.defs.find((d) => d.example)!.example}”</div>}
          </div>
        ))}
      <div className="links">
        {dictLinks(word).map((l) => (
          <a key={l.name} href={l.url} target="_blank" rel="noreferrer">
            {l.name}
          </a>
        ))}
        <span className="spacer" />
        {own ? (
          <span className="muted">Есть в словаре</span>
        ) : (
          <button className="btn sm marker" onClick={add} disabled={adding || !info}>
            <Icon name="plus" /> В словарь
          </button>
        )}
      </div>
    </>
  )
}

/** Слово или фраза с подсказкой при наведении */
export function HW({ w, children }: { w: string; children?: ReactNode }) {
  return (
    <span className="hw" data-hw={w.trim()}>
      {children ?? w}
    </span>
  )
}

/** Текст, в котором каждое английское слово получает подсказку */
export function HoverText({ text }: { text: string }) {
  const parts = text.split(/([A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß'’-]*[A-Za-zÄÖÜäöüß]|[A-Za-z])/g)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 && p.length > 1 ? (
          <span key={i} className="hw" data-hw={p.replace(/’/g, "'")}>
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  )
}

/** Обёртка английских слов в HTML-контенте (для правил) */
export function wrapEnglishInHtml(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  for (const n of nodes) {
    if (!/[A-Za-z]{2,}/.test(n.data) || n.parentElement?.closest('a,code,.hw')) continue
    const frag = document.createDocumentFragment()
    const parts = n.data.split(/([A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß'’-]*[A-Za-zÄÖÜäöüß])/g)
    parts.forEach((p, i) => {
      if (i % 2 === 1) {
        const s = document.createElement('span')
        s.className = 'hw'
        s.dataset.hw = p.replace(/’/g, "'")
        s.textContent = p
        frag.appendChild(s)
      } else if (p) frag.appendChild(document.createTextNode(p))
    })
    n.replaceWith(frag)
  }
}
