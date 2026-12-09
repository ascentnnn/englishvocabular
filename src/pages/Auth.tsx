import { useState } from 'react'
import { api } from '../lib/api'
import { PasswordInput } from '../components/ui'

function Art() {
  return (
    <section className="auth-art" aria-hidden="true">
      <div className="auth-words">
        <span>remember</span>
        <span>look forward to</span>
        <span>hang up on</span>
        <span>abandon</span>
        <span>all-nighter</span>
      </div>
      <div className="hero-text">
        Английский всей семьёй.
        <span>Слова, карточки и фильмы в одном месте.</span>
      </div>
    </section>
  )
}

function Brand({ lead }: { lead: string }) {
  return (
    <div>
      <span className="brand">
        <i aria-hidden="true" /> Словарик
      </span>
      <p className="lead">{lead}</p>
    </div>
  )
}

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [login, setLogin] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [remember, setRemember] = useState(true)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const switchTo = (m: 'login' | 'register') => (setMode(m), setErr(''), setSent(false))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    if (mode === 'register' && password !== password2) return setErr('Пароли не совпадают. Введите одинаковый пароль в оба поля.')
    setBusy(true)
    try {
      if (mode === 'login') {
        await api('/auth/login', { body: { login, password, remember } })
        onDone()
      } else {
        await api('/auth/register', { body: { login, password, name } })
        setSent(true)
        setPassword('')
        setPassword2('')
        setMode('login')
      }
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
          <Brand lead="Войдите или отправьте заявку, чтобы присоединиться." />
          <div className="auth-tabs">
            <button type="button" aria-pressed={mode === 'login'} className={mode === 'login' ? 'on' : ''} onClick={() => switchTo('login')}>
              Вход
            </button>
            <button type="button" aria-pressed={mode === 'register'} className={mode === 'register' ? 'on' : ''} onClick={() => switchTo('register')}>
              Регистрация
            </button>
          </div>
          {sent && <div className="auth-ok" role="status">Заявка отправлена. Как только администратор откроет доступ, войдите со своим логином и паролем.</div>}
          {mode === 'register' && (
            <label className="field">
              Как вас зовут
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Маша" autoComplete="name" />
            </label>
          )}
          <label className="field">
            Логин
            <input className="input" autoFocus autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} />
          </label>
          <label className="field">
            Пароль
            <PasswordInput autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {mode === 'register' && (
            <label className="field">
              Пароль ещё раз
              <PasswordInput autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} />
            </label>
          )}
          {mode === 'login' && (
            <label className="check" title="60 дней не придётся вводить пароль. Не ставьте на чужом компьютере.">
              <input type="checkbox" className="cbx" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Запомнить меня
            </label>
          )}
          {err && (
            <div className="err" role="alert">
              {err}
            </div>
          )}
          <button className="btn primary" style={{ minHeight: 48 }} disabled={busy || !login || !password || (mode === 'register' && !password2)}>
            {mode === 'login' ? (busy ? 'Вхожу…' : 'Войти') : busy ? 'Отправляю…' : 'Отправить заявку'}
          </button>
          <p className="muted small">
            {mode === 'login'
              ? 'Забыли пароль? Напишите администратору сайта: он подскажет или сбросит пароль.'
              : 'После заявки администратор откроет доступ, обычно в тот же день.'}
          </p>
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
          <Brand lead="Первый запуск. Создайте аккаунт администратора: с него вы будете открывать доступ родным и делать резервные копии." />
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
            <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {err && <div className="err">{err}</div>}
          <button className="btn primary" style={{ minHeight: 48 }} disabled={!login || !password}>
            Создать и войти
          </button>
        </form>
      </div>
    </div>
  )
}
