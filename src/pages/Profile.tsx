import { useState } from 'react'
import { api } from '../lib/api'
import { downloadZip } from '../lib/backup'
import { Icon, useToast } from '../components/ui'
import { useMe } from '../App'

export function ProfilePage() {
  const { me } = useMe()
  const toast = useToast()
  const [oldPassword, setOld] = useState('')
  const [newPassword, setNew] = useState('')
  const [progress, setProgress] = useState('')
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
        <h1>Профиль</h1>
      </div>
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
            <input className="input" type="password" value={oldPassword} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" />
          </label>
          <label className="field">
            Новый пароль
            <input className="input" type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" />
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
