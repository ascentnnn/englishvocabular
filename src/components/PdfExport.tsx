import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { plural, type Word } from '../lib/api'
import { getPrefs } from '../lib/prefs'
import { isDe } from '../lib/lang'
import { Icon, Modal, useToast } from './ui'

// Экспорт выбранных слов в PDF «для зубрёжки» в стиле сайта.
// Страницы A4 собираются из HTML (794×1123 px при 96 dpi), затем снимаются в картинку
// и складываются в PDF — так кириллица и шрифты сайта выглядят ровно как в предпросмотре.

const ACCENT: Record<string, string> = { blue: '#2563ff', green: '#0b7a3b', orange: '#c93e0c', violet: '#6d3bf5', pink: '#d02c78' }
const PAGE_W = 794
const PAGE_H = 1123

type Opts = { title: string; transcription: boolean; translation: 'show' | 'hide'; cols: 1 | 2; voice: 'uk' | 'us' }

function pages<T>(rows: T[], first: number, rest: number): T[][] {
  const out: T[][] = [rows.slice(0, first)]
  for (let i = first; i < rows.length; i += rest) out.push(rows.slice(i, i + rest))
  return out.filter((p, i) => p.length || i === 0)
}

const ART: Record<string, string> = { m: 'der', f: 'die', n: 'das', pl: 'die' }
const ART_C: Record<string, string> = { m: '#1f55e0', f: '#c2362f', n: '#0b7a46', pl: '#5f6670' }

function ipaOf(w: Word, o: Opts) {
  return o.voice === 'us' ? w.transcription_us || w.transcription_uk : w.transcription_uk || w.transcription_us
}

// Страница: маленькая шапка (название, число слов, дата) и крупная таблица с линиями — удобно повторять и закрывать колонку рукой.
function Sheet({ words, o, accent, pageNo, total, startIndex, first, count }: { words: Word[]; o: Opts; accent: string; pageNo: number; total: number; startIndex: number; first: boolean; count: number }) {
  const date = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
  const half = o.cols === 2 ? Math.ceil(words.length / 2) : words.length
  const columns = o.cols === 2 ? [words.slice(0, half), words.slice(half)] : [words]
  return (
    <div className="pdf-page" style={{ ['--acc' as string]: accent }}>
      <div className="pdf-head2">
        <div>
          <h1>{o.title || 'Слова для повторения'}</h1>
          <p>
            {plural(count, 'слово', 'слова', 'слов')} · {date}
            {o.translation === 'hide' ? ' · перевод впишите сами' : ''}
          </p>
        </div>
        <span className="pdf-pn">
          Словарик · {pageNo}/{total}
        </span>
      </div>
      <div className={'pdf-cols c' + o.cols}>
        {columns.map((col, ci) => (
          <table key={ci} className="pdf-table">
            <thead>
              <tr>
                <th className="n">№</th>
                <th>Слово</th>
                <th>Перевод</th>
              </tr>
            </thead>
            <tbody>
              {col.map((w, i) => (
                <tr key={w.id}>
                  <td className="n">{startIndex + 1 + (ci ? half : 0) + i}</td>
                  <td className="w">
                    <b>
                      {w.gender && ART[w.gender] && <span style={{ color: ART_C[w.gender] }}>{ART[w.gender]} </span>}
                      {w.word}
                    </b>
                    {o.transcription && ipaOf(w, o) && <em>{ipaOf(w, o)}</em>}
                    {w.plural && <em className="pl">{w.plural}</em>}
                  </td>
                  <td className={'t' + (o.translation === 'hide' ? ' blank' : '')}>{o.translation === 'hide' ? '' : w.translation || w.definition}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  )
}

export function PdfExport({ words, onClose }: { words: Word[]; onClose: () => void }) {
  const toast = useToast()
  const prefs = getPrefs()
  const accent = ACCENT[prefs.accent] || ACCENT.blue
  const [o, setO] = useState<Opts>({ title: 'Слова для повторения', transcription: true, translation: 'show', cols: 1, voice: prefs.voice })
  const [busy, setBusy] = useState('')
  const wrap = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  const shot = useRef<HTMLDivElement>(null)

  const perRow = o.cols === 2 ? 2 : 1
  const chunks = useMemo(() => pages(words, 15 * perRow, 15 * perRow), [words, perRow])
  const starts = chunks.map((_, i) => chunks.slice(0, i).reduce((a, c) => a + c.length, 0))

  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const fit = () => setScale(Math.min(1, (el.clientWidth - 34) / PAGE_W))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    document.fonts?.ready.catch(() => {})
  }, [])

  const render = (forShot: boolean) =>
    chunks.map((c, i) => <Sheet key={i + (forShot ? 's' : 'p')} words={c} o={o} accent={accent} pageNo={i + 1} total={chunks.length} startIndex={starts[i]} first={i === 0} count={words.length} />)

  const download = async () => {
    setBusy('Готовлю PDF…')
    try {
      const [{ jsPDF }, h2c] = await Promise.all([import('jspdf'), import('html2canvas')])
      await document.fonts?.ready
      const html2canvas = h2c.default
      const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
      const els = Array.from(shot.current!.querySelectorAll<HTMLElement>('.pdf-page'))
      for (let i = 0; i < els.length; i++) {
        setBusy(`Страница ${i + 1} из ${els.length}…`)
        const canvas = await html2canvas(els[i], { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false })
        if (i) pdf.addPage()
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297)
      }
      const name = (o.title || 'Слова').replace(/[\\/:*?"<>|]+/g, ' ').trim()
      pdf.save(`${name}.pdf`)
      toast('PDF скачан')
    } catch (e: any) {
      toast('Не удалось собрать PDF: ' + (e?.message || e), true)
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal
      title={`PDF для зубрёжки: ${plural(words.length, 'слово', 'слова', 'слов')}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn primary" onClick={download} disabled={!!busy}>
            <Icon name="download" /> {busy || 'Скачать PDF'}
          </button>
        </>
      }
    >
      <div className="pdf-ui">
        <div className="pdf-opts">
          <label className="field">
            Заголовок
            <input className="input" value={o.title} maxLength={80} onChange={(e) => setO({ ...o, title: e.target.value })} />
          </label>
          <div className="field">
            Перевод
            <div className="seg">
              <button className={o.translation === 'show' ? 'on' : ''} aria-pressed={o.translation === 'show'} onClick={() => setO({ ...o, translation: 'show' })}>
                Показать
              </button>
              <button className={o.translation === 'hide' ? 'on' : ''} aria-pressed={o.translation === 'hide'} onClick={() => setO({ ...o, translation: 'hide' })}>
                Скрыть, проверю себя
              </button>
            </div>
          </div>
          <div className="field">
            Колонки
            <div className="seg">
              <button className={o.cols === 1 ? 'on' : ''} aria-pressed={o.cols === 1} onClick={() => setO({ ...o, cols: 1 })}>
                Одна, крупно
              </button>
              <button className={o.cols === 2 ? 'on' : ''} aria-pressed={o.cols === 2} onClick={() => setO({ ...o, cols: 2 })}>
                Две, компактно
              </button>
            </div>
          </div>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" className="cbx" checked={o.transcription} onChange={(e) => setO({ ...o, transcription: e.target.checked })} /> {isDe() ? 'Произношение' : `Транскрипция (${o.voice === 'us' ? 'американская' : 'британская'})`}
          </label>
        </div>
        <div className="pdf-preview" ref={wrap} aria-label="Предпросмотр PDF">
          {chunks.map((_, i) => (
            <div key={i} className="pdf-frame" style={{ width: PAGE_W * scale, height: PAGE_H * scale }}>
              <div style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}>{render(false)[i]}</div>
            </div>
          ))}
        </div>
      </div>
      <div ref={shot} className="pdf-offscreen" aria-hidden="true">
        {render(true)}
      </div>
    </Modal>
  )
}
