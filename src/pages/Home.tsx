import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, plural, type CardSet, type FilmMeta, type RuleMeta } from '../lib/api'
import { speak, prefAudio } from '../lib/dict'
import { useWords } from '../components/hover'
import { Icon, useAsync } from '../components/ui'
import { NAV, useMe } from '../App'

function greeting() {
  const h = new Date().getHours()
  if (h < 5) return 'Доброй ночи'
  if (h < 12) return 'Доброе утро'
  if (h < 18) return 'Добрый день'
  return 'Добрый вечер'
}

export function HomePage() {
  const { me } = useMe()
  const { words } = useWords()
  const nav = useNavigate()
  const data = useAsync(
    () => Promise.all([api<{ sets: CardSet[] }>('/sets'), api<{ rules: RuleMeta[] }>('/rules'), api<{ films: FilmMeta[] }>('/films')]),
    [],
  )
  const [sets, rules, films] = data.data || [{ sets: [] }, { rules: [] }, { films: [] }]
  const [open, setOpen] = useState<Set<number>>(new Set())
  const learning = words.filter((w) => w.status === 1)
  const review = (learning.length ? learning : words.filter((w) => w.status === 0)).slice(0, 12)
  const learned = words.filter((w) => w.status === 2).length

  const reviewAsCards = () => {
    sessionStorage.setItem('draft-cards', JSON.stringify(review.map((w) => ({ term: w.word, definition: w.translation || w.definition, word_id: w.id }))))
    nav('/cards/new')
  }

  const name = me.user.name || me.user.login
  return (
    <div className="page">
      <section className="home-hero">
        <div className="hello-wrap">
          <h1 className="hello">
            {greeting()}, {name}.
          </h1>
          <p className="hello-sub">{review.length ? (learning.length ? `Сегодня на повторение ${plural(review.length, 'слово', 'слова', 'слов')}.` : 'Можно начать учить новые слова.') : 'Начните с того, что добавите первые слова в словарь.'}</p>
        </div>
        <div className="hero-acts">
          {review.length ? (
            <button className="btn light" onClick={reviewAsCards}>
              <Icon name="play" /> Повторить слова
            </button>
          ) : null}
          <Link className={'btn ' + (review.length ? 'line' : 'light')} to="/words">
            <Icon name="plus" /> Добавить слово
          </Link>
        </div>
      </section>

      <h2 className="home-label">Разделы</h2>
      <div className="secs">
        {NAV.map((n) => {
          const meta =
            n.sec === 'words'
              ? { num: words.length, unit: plural(words.length, 'слово', 'слова', 'слов').replace(/^\d+ /, ''), go: 'Открыть словарь' }
              : n.sec === 'cards'
                ? { num: sets.sets.length, unit: plural(sets.sets.length, 'набор', 'набора', 'наборов').replace(/^\d+ /, ''), go: 'Учить' }
                : n.sec === 'rules'
                  ? { num: rules.rules.length, unit: plural(rules.rules.length, 'правило', 'правила', 'правил').replace(/^\d+ /, ''), go: 'Читать' }
                  : { num: films.films.length, unit: plural(films.films.length, 'файл', 'файла', 'файлов').replace(/^\d+ /, ''), go: 'Открыть' }
          return (
            <Link key={n.to} to={n.to} className={'sec-card sec-' + n.sec}>
              <span className="sec-ico">
                <Icon name={n.icon} />
              </span>
              <h3>{n.label}</h3>
              <p>{n.hint}</p>
              <span className="sec-meta">
                <span>
                  <b>{meta.num}</b>
                  {meta.unit}
                </span>
                <span className="sec-go">{meta.go}</span>
              </span>
            </Link>
          )
        })}
      </div>

      <div className="home-cols">
        <section>
          <h2 className="sec-title">{learning.length ? 'Повторить сегодня' : 'Новые слова'}</h2>
          {review.length === 0 ? (
            <p className="muted">
              Пока нечего повторять. <Link to="/words">Добавьте слова в словарь</Link>, и они появятся здесь.
            </p>
          ) : (
            <>
              <p className="muted small" style={{ marginTop: -6 }}>
                Нажмите на слово, чтобы увидеть перевод и услышать произношение.
              </p>
              <div className="review">
                {review.map((w) => (
                  <button
                    key={w.id}
                    className={'review-word' + (open.has(w.id) ? ' open' : '')}
                    onClick={() => {
                      setOpen((s) => new Set(s).add(w.id))
                      speak(w.word, prefAudio(w))
                    }}
                  >
                    <b>{w.word}</b>
                    <span>{open.has(w.id) ? w.translation || w.definition || '—' : w.transcription_uk || w.transcription_us || 'нажмите'}</span>
                  </button>
                ))}
              </div>
              <div className="row" style={{ marginTop: 16 }}>
                <button className="btn accent" onClick={reviewAsCards}>
                  <Icon name="cards" /> Учить карточками
                </button>
                <Link className="btn ghost" to="/words">
                  Весь словарь
                </Link>
              </div>
            </>
          )}
        </section>
        <section>
          <h2 className="sec-title">Недавнее</h2>
          <div className="panel">
            {[...films.films.map((f) => ({ k: 'f' + f.id, t: f.title, at: f.created_at, to: '/films/' + f.id, film: true })), ...rules.rules.map((r) => ({ k: 'r' + r.id, t: r.title, at: r.updated_at, to: '/rules/' + r.id, film: false }))]
              .sort((a, b) => b.at - a.at)
              .slice(0, 6)
              .map((x) => (
                <Link key={x.k} to={x.to} className="doc-item">
                  {x.film ? (
                    <span className="doc-badge sec-films" style={{ background: 'color-mix(in srgb, var(--sc) 13%, var(--paper))', color: 'var(--sc)' }}>
                      <Icon name="folder" />
                    </span>
                  ) : (
                    <span className="doc-badge sec-rules" style={{ background: 'color-mix(in srgb, var(--sc) 13%, var(--paper))', color: 'var(--sc)' }}>
                      <Icon name="rule" />
                    </span>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <h4>{x.t}</h4>
                    <p className="small">{x.film ? 'Файл' : 'Правило'}</p>
                  </div>
                </Link>
              ))}
            {!films.films.length && !rules.rules.length && <div className="empty" style={{ padding: 32 }}>Здесь появятся последние файлы и правила.</div>}
          </div>
        </section>
      </div>
    </div>
  )
}
