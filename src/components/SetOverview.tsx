import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, plural, type Card } from '../lib/api'
import { getStats, lastDays, streak, type SetStats } from '../lib/setstats'
import { Icon, useToast } from './ui'

const LEARNED = 2
type C = Card & { id: number }
type Rec = { mode: 'flash' | 'learn' | 'test' | 'match'; title: string; why: string; cta: string }

function ago(t?: number) {
  if (!t) return 'ещё не было'
  const d = Math.floor((Date.now() - t) / 86400000)
  if (d <= 0) return 'сегодня'
  if (d === 1) return 'вчера'
  return plural(d, 'день', 'дня', 'дней') + ' назад'
}

const MODE_RU: Record<string, string> = { flash: 'карточки', learn: 'заучивание', test: 'тест', match: 'подбор' }

/** Обзор набора: прогресс, активность, трудные слова и подсказка, чем заняться. */
export function SetOverview({ setId, cards }: { setId: string; cards: C[] }) {
  const toast = useToast()
  const [stats, setStats] = useState<SetStats>(() => getStats(setId))
  const [starred, setStarred] = useState(false)
  useEffect(() => {
    const h = () => setStats(getStats(setId))
    window.addEventListener('setstats', h)
    return () => window.removeEventListener('setstats', h)
  }, [setId])

  const total = cards.length
  const fresh = cards.filter((c) => !(c.progress || 0)).length
  const done = cards.filter((c) => (c.progress || 0) >= LEARNED).length
  const mid = total - fresh - done
  const pct = total ? Math.round((done / total) * 100) : 0
  const days = lastDays(stats, 14)
  const maxDay = Math.max(1, ...days.map((d) => d.total))
  const week = days.slice(-7).reduce((a, d) => ({ ok: a.ok + d.ok, total: a.total + d.total }), { ok: 0, total: 0 })
  const acc = week.total ? Math.round((week.ok / week.total) * 100) : null
  const lastTest = stats.tests[stats.tests.length - 1]
  const st = streak(stats)
  const studiedToday = !!stats.days[new Date().toLocaleDateString('sv-SE')]?.total

  const weak = useMemo(
    () => cards.filter((c) => (stats.miss[c.id] || 0) >= 1).sort((a, b) => (stats.miss[b.id] || 0) - (stats.miss[a.id] || 0)).slice(0, 6),
    [cards, stats],
  )

  const recs: Rec[] = []
  if (done === total) {
    recs.push(
      lastTest && lastTest.pct >= 90
        ? { mode: 'match', title: 'Освежите набор в подборе', why: `Всё выучено, последний тест на ${lastTest.pct}%. Короткая разминка поможет не забыть.`, cta: 'Открыть подбор' }
        : { mode: 'test', title: 'Проверьте себя тестом', why: 'Все карточки выучены. Тест покажет, что действительно держится в памяти.', cta: 'Пройти тест' },
    )
  } else if (mid > 0) {
    recs.push({ mode: 'learn', title: `Закрепите ${plural(mid, 'карточку', 'карточки', 'карточек')}`, why: 'Они уже в процессе: ещё один-два правильных ответа, и они выучены.', cta: 'Продолжить заучивание' })
  } else if (done === 0) {
    recs.push({ mode: 'learn', title: 'Начните с заучивания', why: `${plural(fresh, 'новая карточка', 'новые карточки', 'новых карточек')}. Сначала выбор из вариантов, потом ответ своими словами.`, cta: 'Начать заучивание' })
  } else {
    recs.push({ mode: 'learn', title: `Выучите оставшиеся ${fresh}`, why: `Выучено ${done} из ${total}. Осталось совсем немного.`, cta: 'Продолжить заучивание' })
  }
  const more: Rec[] = []
  if (recs[0].mode !== 'flash' && fresh > 0) more.push({ mode: 'flash', title: 'Пролистать карточки', why: 'Познакомиться с новыми словами без оценок', cta: '' })
  if (recs[0].mode !== 'test' && done >= 4) more.push({ mode: 'test', title: 'Тест по набору', why: lastTest ? `Прошлый результат ${lastTest.pct}%` : 'Ещё не проходили', cta: '' })
  if (recs[0].mode !== 'match' && total >= 3) more.push({ mode: 'match', title: 'Подбор пар', why: 'Быстрая разминка, без таймера', cta: '' })
  const rec = recs[0]

  const starWeak = async () => {
    const updates = weak.filter((c) => !c.starred).map((c) => ({ id: c.id, starred: 1 }))
    if (updates.length) await api('/cards/progress', { body: { updates } }).catch((e) => toast(e.message, true))
    setStarred(true)
    toast('Трудные слова отмечены звёздочкой. Включите «Только отмеченные», чтобы учить только их.')
    setTimeout(() => window.location.reload(), 900)
  }

  const R = 46
  const L = 2 * Math.PI * R

  return (
    <section className="set-overview" aria-label="Статистика набора">
      <div className="panel so-progress">
        <div className="so-ring" role="img" aria-label={`Выучено ${pct}%`}>
          <svg viewBox="0 0 108 108" width="108" height="108" aria-hidden="true">
            <circle cx="54" cy="54" r={R} className="so-ring-bg" />
            <circle cx="54" cy="54" r={R} className="so-ring-fg" strokeDasharray={`${(L * pct) / 100} ${L}`} />
          </svg>
          <b>{pct}%</b>
        </div>
        <div className="so-main">
          <h2>Выучено {done} из {total}</h2>
          <div className="so-bar" aria-hidden="true">
            <i className="s-done" style={{ flexGrow: done }} />
            <i className="s-mid" style={{ flexGrow: mid }} />
            <i className="s-new" style={{ flexGrow: fresh }} />
          </div>
          <ul className="so-legend">
            <li><span className="dot s-done" />Выучено <b>{done}</b></li>
            <li><span className="dot s-mid" />Учу <b>{mid}</b></li>
            <li><span className="dot s-new" />Новые <b>{fresh}</b></li>
          </ul>
        </div>
        <dl className="so-facts">
          <div><dt>Дней подряд</dt><dd>{st}</dd></div>
          <div><dt>Точность за неделю</dt><dd>{acc == null ? '—' : acc + '%'}</dd></div>
          <div><dt>Последний тест</dt><dd>{lastTest ? lastTest.pct + '%' : '—'}</dd></div>
          <div><dt>Последнее занятие</dt><dd className="sm">{ago(stats.last?.t)}{stats.last ? `, ${MODE_RU[stats.last.mode] || ''}` : ''}</dd></div>
        </dl>
        <div className="so-act-k">Занятия за 14 дней</div>
        <div className="so-activity" aria-label="Ответов за последние 14 дней">
          {days.map((d) => (
            <span key={d.day} title={`${d.label}: ${d.total ? `${d.ok} из ${d.total} верно` : 'без занятий'}`} style={{ ['--h' as string]: d.total ? Math.max(10, (d.total / maxDay) * 100) + '%' : '4px' }} className={d.total ? 'on' : ''} />
          ))}
        </div>
      </div>

      <div className="so-next">
        <div className="so-rec">
          <div className="so-rec-k">Что сделать сейчас</div>
          <h3>{rec.title}</h3>
          <p>{rec.why}</p>
          {!studiedToday && st > 0 && <p className="so-streak">Позанимайтесь сегодня, чтобы не прервать серию из {plural(st, 'дня', 'дней', 'дней')}.</p>}
          <Link className="btn so-cta" to={`/cards/${setId}/${rec.mode}`}>
            <Icon name="play" /> {rec.cta}
          </Link>
        </div>
        {more.length > 0 && (
          <div className="panel so-more">
            <div className="so-more-k">Другие упражнения</div>
            {more.map((m) => (
              <Link key={m.mode} className="so-ex" to={`/cards/${setId}/${m.mode}`}>
                <span className="so-ex-t">{m.title}</span>
                <span className="so-ex-w">{m.why}</span>
                <Icon name="right" />
              </Link>
            ))}
          </div>
        )}
      </div>

      {weak.length > 0 && (
        <div className="panel so-weak">
          <div className="so-weak-head">
            <h3>Трудные слова</h3>
            <span className="muted small">Чаще всего ошибались</span>
            <span className="grow" />
            <button className="btn sm" onClick={starWeak} disabled={starred}>
              <Icon name="star" /> Отметить для повторения
            </button>
          </div>
          <ul>
            {weak.map((c) => (
              <li key={c.id}>
                <span className="en">{c.term}</span>
                <span className="muted">{c.definition}</span>
                <span className="so-miss" title="Ошибок">{Math.ceil(stats.miss[c.id])}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
