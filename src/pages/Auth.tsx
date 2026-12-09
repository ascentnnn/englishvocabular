import { useState } from 'react'
import { api } from '../lib/api'

function Art() {
  return (
    <div className="auth-art" aria-hidden="true">
      <div className="frame ru">мне жаль Х</div>
      <div className="frame">I feel bad for X</div>
      <div className="frame dim">I look forward to X</div>
    </div>
  )
}

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await api('/auth/login', { body: { login, password } })
      onDone()
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="auth">
      <Art />
      <div className="auth-form">
      <form className="auth-card stack" onSubmit={submit}>
        <div>
          <span className="brand">
            <i /> Словарик
          </span>
          <p className="lead">Английский всей семьёй: слова, карточки, правила и фильмы.</p>
        </div>
        <label className="field">
          Логин
          <input className="input" autoFocus autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} />
        </label>
        <label className="field">
          Пароль
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="err">{err}</div>}
        <button className="btn accent" style={{ minHeight: 48 }} disabled={busy || !login || !password}>
          {busy ? 'Вхожу…' : 'Войти'}
        </button>
        <p className="muted small">Забыли пароль? Напишите тому, кто завёл вам аккаунт: он подскажет или сбросит пароль.</p>
      </form>
      </div>
    </div>
  )
}

export function SetupPage({ onDone }: { onDone: () => void }) {
  const [login, setLogin] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    try {
      await api('/setup', { body: { login, password, name } })
      onDone()
    } catch (e: any) {
      setErr(e.message)
    }
  }
  return (
    <div className="auth">
      <Art />
      <div className="auth-form">
      <form className="auth-card stack" onSubmit={submit}>
        <div>
          <span className="brand">
            <i /> Словарик
          </span>
          <p className="lead">Первый запуск. Создайте аккаунт администратора: с него вы будете добавлять родных и делать резервные копии.</p>
        </div>
        <label className="field">
          Как вас зовут
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Папа" />
        </label>
        <label className="field">
          Логин
          <input className="input" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} />
        </label>
        <label className="field">
          Пароль
          <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="err">{err}</div>}
        <button className="btn accent" style={{ minHeight: 48 }} disabled={!login || !password}>
          Создать и войти
        </button>
      </form>
      </div>
    </div>
  )
}
