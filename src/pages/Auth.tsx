import { useState } from 'react'
import { api } from '../lib/api'
import { PasswordInput } from '../components/ui'

function Art() {
  return (
    <section className="auth-art" aria-hidden="true">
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
  const [loginState, setLogin] = useState('')
  const [name, setName] = useState('')
  const [passwordState, setPassword] = useState('')
  const [password2State, setPassword2] = useState('')
  const [remember, setRemember] = useState(true)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const switchTo = (m: 'login' | 'register') => (setMode(m), setErr(''))

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErr('')
    // Автозаполнение паролей (Chrome и Safari на iPhone) вписывает логин и пароль, не сообщая об этом странице.
    // Поэтому берём значения прямо из полей формы, а не только из состояния.
    const f = new FormData(e.currentTarget)
    const login = String(f.get('username') ?? '').trim() || loginState
    const password = String(f.get('password') ?? '') || passwordState
    const password2 = String(f.get('password2') ?? '') || password2State
    if (!login || !password) return setErr('Введите логин и пароль.')
    if (mode === 'register' && !password2) return setErr('Введите пароль ещё раз.')
    if (mode === 'register' && password !== password2) return setErr('Пароли не совпадают. Введите одинаковый пароль в оба поля.')
    setBusy(true)
    try {
      if (mode === 'login') {
        await api('/auth/login', { body: { login, password, remember } })
        onDone()
      } else {
        await api('/auth/register', { body: { login, password, name } })
        onDone()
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
          <Brand lead="Войдите или зарегистрируйтесь, чтобы присоединиться." />
          <div className="auth-tabs">
            <button type="button" aria-pressed={mode === 'login'} className={mode === 'login' ? 'on' : ''} onClick={() => switchTo('login')}>
              Вход
            </button>
            <button type="button" aria-pressed={mode === 'register'} className={mode === 'register' ? 'on' : ''} onClick={() => switchTo('register')}>
              Регистрация
            </button>
          </div>
          {mode === 'register' && (
            <label className="field">
              Как вас зовут
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Маша" autoComplete="name" />
            </label>
          )}
          <label className="field">
            Логин
            <input className="input" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={loginState} onChange={(e) => setLogin(e.target.value)} onInput={(e) => setLogin(e.currentTarget.value)} />
          </label>
          <label className="field">
            Пароль
            <PasswordInput name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={passwordState} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {mode === 'register' && (
            <label className="field">
              Пароль ещё раз
              <PasswordInput name="password2" autoComplete="new-password" value={password2State} onChange={(e) => setPassword2(e.target.value)} />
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
          <button type="submit" className="btn primary" style={{ minHeight: 48 }} disabled={busy}>
            {mode === 'login' ? (busy ? 'Вхожу…' : 'Войти') : busy ? 'Создаю…' : 'Зарегистрироваться'}
          </button>
          <p className="muted small">
            {mode === 'login'
              ? 'Забыли пароль? Напишите администратору сайта: он подскажет или сбросит пароль.'
              : 'Аккаунт создастся сразу, и вы войдёте на сайт.'}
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
