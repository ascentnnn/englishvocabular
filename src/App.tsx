import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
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
import { HomePage } from './pages/Home'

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
            <Route path="/" element={<HomePage />} />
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
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      </WordsProvider>
    </MeCtx.Provider>
  )
}

const NAV = [
  { to: '/words', label: 'Словарь', icon: 'book', color: 'var(--c-words)', cls: '' },
  { to: '/cards', label: 'Карточки', icon: 'cards', color: 'var(--c-cards)', cls: '' },
  { to: '/rules', label: 'Правила', icon: 'rule', color: 'var(--c-rules)', cls: '' },
  { to: '/films', label: 'Фильмы', icon: 'film', color: 'var(--c-films)', cls: 'films' },
]

function sectionColor(path: string) {
  const n = NAV.find((x) => path.startsWith(x.to))
  if (!n) return 'var(--c-words)'
  return n.color
}

function Shell({ children }: { children: ReactNode }) {
  const { me } = useMe()
  const [search, setSearch] = useState(false)
  const [menu, setMenu] = useState(false)
  const nav = useNavigate()
  const loc = useLocation()
  useEffect(() => setMenu(false), [loc.pathname])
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
  const name = me.user.name || me.user.login
  return (
    <div className="shell" style={{ ['--sec' as any]: sectionColor(loc.pathname) }}>
      <header className="topbar">
        <div className="topbar-in">
          <NavLink to="/" className="brand" aria-label="Словарик, на главную">
            <i /> Словарик
          </NavLink>
          <nav className="nav" aria-label="Разделы">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className={n.cls} style={{ ['--navc' as any]: n.color }} title={n.label}>
                <Icon name={n.icon} /> <span>{n.label}</span>
              </NavLink>
            ))}
          </nav>
          <button className="searchbox" onClick={() => setSearch(true)} aria-label="Поиск по всем разделам">
            <Icon name="search" /> <span>Искать везде…</span> <kbd>Ctrl K</kbd>
          </button>
          <div className="usermenu">
            <button className="avatar" onClick={() => setMenu(!menu)} aria-label="Меню профиля" aria-expanded={menu}>
              {name.slice(0, 1).toUpperCase()}
            </button>
            {menu && (
              <div className="menu" role="menu">
                <div className="who">{name}</div>
                <NavLink to="/profile">
                  <Icon name="settings" /> Настройки и профиль
                </NavLink>
                {me.user.is_admin ? (
                  <NavLink to="/admin">
                    <Icon name="shield" /> Админка
                  </NavLink>
                ) : null}
                <button onClick={logout}>
                  <Icon name="logout" /> Выйти
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <main className="main">
        <div className="route" key={loc.pathname.split('/').slice(0, 3).join('/')}>
          {children}
        </div>
      </main>
      <nav className="mobile-nav" aria-label="Разделы">
        <NavLink to="/" end>
          <Icon name="home" />
          Главная
        </NavLink>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className={n.cls} style={{ ['--navc' as any]: n.color }}>
            <Icon name={n.icon} />
            {n.label}
          </NavLink>
        ))}
      </nav>
      {search && <SearchPalette onClose={() => setSearch(false)} onGo={(p) => (setSearch(false), nav(p))} />}
    </div>
  )
}
