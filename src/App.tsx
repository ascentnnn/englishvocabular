import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { api, type User } from './lib/api'
import { Icon, ToastProvider } from './components/ui'
import { WordsProvider } from './components/hover'
import { SearchPalette } from './components/SearchPalette'
import { LoginPage, SetupPage } from './pages/Auth'
import { DictionaryPage } from './pages/Dictionary'
import { SetsPage, SetEditPage, SetStudyPage } from './pages/Sets'
import { RulesPage, RuleEditPage } from './pages/Rules'
import { FilmsPage, FilmViewPage } from './pages/Films'
import { AdminPage } from './pages/Admin'
import { ProfilePage } from './pages/Profile'

type Me = { user: User; passwordView: boolean; storage: string }
const MeCtx = createContext<{ me: Me; refresh: () => void } | null>(null)
export const useMe = () => useContext(MeCtx)!

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Gate />
      </BrowserRouter>
    </ToastProvider>
  )
}

function Gate() {
  const [state, setState] = useState<'loading' | 'setup' | 'login' | 'in'>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const check = useCallback(async () => {
    try {
      const m = await api<Me>('/auth/me')
      setMe(m)
      setState('in')
    } catch {
      try {
        const s = await api<{ needsSetup: boolean }>('/setup')
        setState(s.needsSetup ? 'setup' : 'login')
      } catch {
        setState('login')
      }
    }
  }, [])
  useEffect(() => {
    check()
    const lost = () => setState('login')
    window.addEventListener('auth-lost', lost)
    return () => window.removeEventListener('auth-lost', lost)
  }, [check])

  if (state === 'loading') return <div className="auth muted">Загрузка…</div>
  if (state === 'setup') return <SetupPage onDone={check} />
  if (state === 'login') return <LoginPage onDone={check} />
  return (
    <MeCtx.Provider value={{ me: me!, refresh: check }}>
      <WordsProvider>
        <Shell>
          <Routes>
            <Route path="/" element={<Navigate to="/words" replace />} />
            <Route path="/words" element={<DictionaryPage />} />
            <Route path="/cards" element={<SetsPage />} />
            <Route path="/cards/new" element={<SetEditPage />} />
            <Route path="/cards/:id/edit" element={<SetEditPage />} />
            <Route path="/cards/:id" element={<SetStudyPage />} />
            <Route path="/cards/:id/:mode" element={<SetStudyPage />} />
            <Route path="/rules" element={<RulesPage />} />
            <Route path="/rules/:id" element={<RuleEditPage />} />
            <Route path="/films" element={<FilmsPage />} />
            <Route path="/films/:id" element={<FilmViewPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            {me!.user.is_admin ? <Route path="/admin" element={<AdminPage />} /> : null}
            <Route path="*" element={<Navigate to="/words" replace />} />
          </Routes>
        </Shell>
      </WordsProvider>
    </MeCtx.Provider>
  )
}

const NAV = [
  { to: '/words', label: 'Словарь', icon: 'book' },
  { to: '/cards', label: 'Карточки', icon: 'cards' },
  { to: '/rules', label: 'Правила', icon: 'rule' },
  { to: '/films', label: 'Фильмы', icon: 'film' },
]

function Shell({ children }: { children: ReactNode }) {
  const { me } = useMe()
  const [search, setSearch] = useState(false)
  const nav = useNavigate()
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'л')) {
        e.preventDefault()
        setSearch(true)
      }
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) && !(e.target as HTMLElement).isContentEditable) {
        e.preventDefault()
        setSearch(true)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const logout = async () => {
    await api('/auth/logout', { body: {} })
    location.href = '/'
  }
  return (
    <div className="shell">
      <aside className="side">
        <NavLink to="/words" className="brand">
          <span>Словарик</span>
        </NavLink>
        <nav className="nav">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to}>
              <Icon name={n.icon} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot nav">
          {me.user.is_admin ? (
            <NavLink to="/admin">
              <Icon name="shield" /> Админка
            </NavLink>
          ) : null}
          <NavLink to="/profile">
            <Icon name="user" /> Профиль и копии
          </NavLink>
          <a href="#" onClick={(e) => (e.preventDefault(), logout())}>
            <Icon name="logout" /> Выйти
          </a>
          <div className="who">Вы вошли как {me.user.name || me.user.login}</div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="searchbox" onClick={() => setSearch(true)}>
            <Icon name="search" className="" /> Искать слова, правила, карточки, слайды… <kbd>Ctrl K</kbd>
          </button>
        </header>
        {children}
      </div>
      <nav className="mobile-nav">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to}>
            <Icon name={n.icon} />
            {n.label}
          </NavLink>
        ))}
        <NavLink to={me.user.is_admin ? '/admin' : '/profile'}>
          <Icon name={me.user.is_admin ? 'shield' : 'user'} />
          {me.user.is_admin ? 'Админка' : 'Профиль'}
        </NavLink>
      </nav>
      {search && <SearchPalette onClose={() => setSearch(false)} onGo={(p) => (setSearch(false), nav(p))} />}
    </div>
  )
}
