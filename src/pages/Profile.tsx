import { useState } from 'react'
import { api } from '../lib/api'
import { downloadZip } from '../lib/backup'
import { Icon, useToast , PasswordInput } from '../components/ui'
import { useMe } from '../App'
import { getPrefs, setPrefs, type Prefs } from '../lib/prefs'
import { speak } from '../lib/dict'

export function ProfilePage() {
  const { me } = useMe()
  const toast = useToast()
  const [oldPassword, setOld] = useState('')
  const [newPassword, setNew] = useState('')
  const [progress, setProgress] = useState('')
  const [prefs, setP] = useState<Prefs>(getPrefs())
  const upd = (patch: Partial<Prefs>) => setP(setPrefs(patch))
  const change = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api('/auth/password', { body: { oldPassword, newPassword } })
      setOld('')
      setNew('')
      toast('Пароль изменён')
    } catch (e: any) {
      toast(e.message, true)
    }
  }
  const zip = async () => {
    try {
      await downloadZip('me', setProgress)
      toast('Архив скачан')
    } catch (e: any) {
      setProgress('')
      toast(e.message, true)
    }
  }
  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>Профиль и настройки</h1>
      </div>
      <section className="block panel pad settings">
        <h2>Оформление</h2>
        <div className="set-row">
          <div>
            <b>Тема</b>
            <p className="muted small">Светлая, тёмная или как на устройстве.</p>
          </div>
          <div className="seg" role="group" aria-label="Тема">
            {(['light', 'dark', 'auto'] as const).map((t) => (
              <button key={t} className={prefs.theme === t ? 'on' : ''} aria-pressed={prefs.theme === t} onClick={() => upd({ theme: t })}>
                {t === 'light' ? 'Светлая' : t === 'dark' ? 'Тёмная' : 'Как в системе'}
              </button>
            ))}
          </div>
        </div>
        <div className="set-row">
          <div>
            <b>Цвет кнопок</b>
            <p className="muted small">Главные кнопки, выделение и свечение.</p>
          </div>
          <div className="swatches" role="group" aria-label="Цвет кнопок">
            {([
              ['blue', 'Синий'],
              ['green', 'Зелёный'],
              ['orange', 'Оранжевый'],
              ['violet', 'Фиолетовый'],
              ['pink', 'Розовый'],
            ] as const).map(([k, label]) => (
              <button key={k} className={'swatch sw-' + k + (prefs.accent === k ? ' on' : '')} aria-pressed={prefs.accent === k} aria-label={label} title={label} onClick={() => upd({ accent: k })} />
            ))}
          </div>
        </div>
      </section>
      <section className="block panel pad settings">
        <h2>Произношение</h2>
        <div className="set-row">
          <div>
            <b>Вариант по умолчанию</b>
            <p className="muted small">Так звучат слова при нажатии на значок звука. В подсказке над словом можно включить и другой вариант.</p>
          </div>
          <div className="seg" role="group" aria-label="Произношение">
            {(['uk', 'us'] as const).map((v) => (
              <button key={v} className={prefs.voice === v ? 'on' : ''} aria-pressed={prefs.voice === v} onClick={() => (upd({ voice: v }), speak('water', undefined, v))}>
                {v === 'uk' ? 'Британский' : 'Американский'}
              </button>
            ))}
          </div>
        </div>
      </section>
      <section className="block panel pad">
        <h2>Мои данные одним архивом</h2>
        <p className="muted">
          В архиве всё, что вы добавили: словарь в таблице Excel, наборы карточек (и файлы для импорта в Quizlet), правила как веб-страницы и оригиналы презентаций. Его можно открыть без сайта.
        </p>
        <div className="row">
          <button className="btn primary" onClick={zip} disabled={!!progress}>
            <Icon name="download" /> Скачать всё моё (ZIP)
          </button>
          {progress && <span className="muted small">{progress}</span>}
        </div>
      </section>
      <section className="block panel pad">
        <h2>Сменить пароль</h2>
        <form className="stack" onSubmit={change} style={{ maxWidth: 360 }}>
          <div className="muted small">Логин: {me.user.login}</div>
          <label className="field">
            Текущий пароль
            <PasswordInput value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" />
          </label>
          <label className="field">
            Новый пароль
            <PasswordInput value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" />
          </label>
          <div>
            <button className="btn primary" disabled={!oldPassword || !newPassword}>
              Сохранить пароль
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
