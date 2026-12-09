import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, plural, type CardSet, type FilmMeta, type RuleMeta } from '../lib/api'
import { speak } from '../lib/dict'
import { useWords } from '../components/hover'
import { Icon, useAsync } from '../components/ui'
import { useMe } from '../App'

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
        <h1 className="hello">
          {greeting()}, {name}.
          <span>Что учим сегодня?</span>
        </h1>
        <p className="hello-sub">Слова, карточки, правила и фильмы вашей семьи в одном месте.</p>
      </section>

      <div className="tiles">
        <Link to="/words" className="tile" style={{ ['--tc' as any]: 'var(--c-words)' }}>
          <span className="t-name">
            <Icon name="book" /> Словарь
          </span>
          <span className="t-num">{words.length}</span>
          <span className="t-sub">{words.length ? `выучено ${learned}, учу ${learning.length}` : 'Добавьте первое слово'}</span>
        </Link>
        <Link to="/cards" className="tile" style={{ ['--tc' as any]: 'var(--c-cards)' }}>
          <span className="t-name">
            <Icon name="cards" /> Карточки
          </span>
          <span className="t-num">{sets.sets.length}</span>
          <span className="t-sub">{sets.sets.length ? plural(sets.sets.reduce((a, s) => a + s.count, 0), 'карточка', 'карточки', 'карточек') + ' в наборах' : 'Создайте первый набор'}</span>
        </Link>
        <Link to="/rules" className="tile" style={{ ['--tc' as any]: 'var(--c-rules)' }}>
          <span className="t-name">
            <Icon name="rule" /> Правила
          </span>
          <span className="t-num">{rules.rules.length}</span>
          <span className="t-sub">{rules.rules.length ? 'записанных правил' : 'Запишите первое правило'}</span>
        </Link>
        <Link to="/films" className="tile films" style={{ ['--tc' as any]: 'var(--c-films)' }}>
          <span className="t-name">
            <Icon name="film" /> Фильмы
          </span>
          <span className="t-num">{films.films.length}</span>
          <span className="t-sub">{films.films.length ? 'презентаций со слайдами' : 'Загрузите папку с презентациями'}</span>
        </Link>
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
                      speak(w.word, w.audio_uk || w.audio_us)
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
                    <span className="doc-badge film">PPT</span>
                  ) : (
                    <span className="doc-badge" style={{ ['--sec' as any]: 'var(--c-rules)', ['--sec-soft' as any]: 'color-mix(in srgb, var(--c-rules) 10%, var(--paper))' }}>
                      <Icon name="rule" />
                    </span>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <h4>{x.t}</h4>
                    <p className="small">{x.film ? 'Презентация' : 'Правило'}</p>
                  </div>
                </Link>
              ))}
            {!films.films.length && !rules.rules.length && <div className="empty" style={{ padding: 32 }}>Здесь появятся последние презентации и правила.</div>}
          </div>
        </section>
      </div>
    </div>
  )
}
