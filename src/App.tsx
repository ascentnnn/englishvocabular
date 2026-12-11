import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError, setToken, type User } from './lib/api'
import { Icon, ToastProvider } from './components/ui'
import { getLang, setLang, LANGS, type Lang } from './lib/lang'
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

type Me = { user: User; passwordView: boolean; storage: string; actingAs?: { adminName: string } | null }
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
  const [state, setState] = useState<'loading' | 'setup' | 'login' | 'in' | 'offline'>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const check = useCallback(async () => {
    // Вход сбрасываем только если сервер прямо ответил «нужно войти» (401).
    // Плохая связь на телефоне (после сворачивания, в метро) — не повод выкидывать: пробуем ещё раз.
    for (let attempt = 0; ; attempt++) {
      try {
        const m = await api<Me>('/auth/me')
        setMe(m)
        setState('in')
        return
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          setToken()
          break
        }
        if (attempt >= 5) {
          setState((s) => (s === 'in' ? s : 'offline'))
          return
        }
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
      }
    }
    try {
      const s = await api<{ needsSetup: boolean }>('/setup')
      setState(s.needsSetup ? 'setup' : 'login')
    } catch {
      setState('login')
    }
  }, [])
  useEffect(() => {
    check()
    // какой-то запрос получил 401 — перепроверяем, а не выкидываем сразу
    const lost = () => check()
    window.addEventListener('auth-lost', lost)
    const back = () => {
      if (document.visibilityState === 'visible' && stateRef.current === 'offline') {
        setState('loading')
        check()
      }
    }
    document.addEventListener('visibilitychange', back)
    window.addEventListener('online', back)
    return () => (window.removeEventListener('auth-lost', lost), document.removeEventListener('visibilitychange', back), window.removeEventListener('online', back))
  }, [check])

  if (state === 'offline')
    return (
      <div className="auth muted" style={{ flexDirection: 'column', gap: 12 }}>
        Нет связи с сайтом. Проверьте интернет.
        <button className="btn primary" onClick={() => (setState('loading'), check())}>
          Повторить
        </button>
      </div>
    )
  if (state === 'loading') return <div className="auth muted">Загрузка…</div>
  if (state === 'setup') return <SetupPage onDone={check} />
  if (state === 'login') return <LoginPage onDone={check} />
  return (
    <MeCtx.Provider value={{ me: me!, refresh: check }}>
      <LangKeyed me={me!} />
    </MeCtx.Provider>
  )
}

// При смене языка всё содержимое пересоздаётся и заново загружает слова, правила, файлы и карточки этого языка.
function LangKeyed({ me }: { me: Me }) {
  const [lang, setL] = useState<Lang>(getLang())
  useEffect(() => {
    const h = () => setL(getLang())
    window.addEventListener('lang', h)
    return () => window.removeEventListener('lang', h)
  }, [])
  return (
      <WordsProvider key={lang}>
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
  )
}

function LangSwitch({ compact }: { compact?: boolean }) {
  const nav = useNavigate()
  const loc = useLocation()
  const cur = getLang()
  const go = (l: Lang) => {
    if (l === cur) return
    setLang(l)
    // открытая карточка или правило принадлежат другому языку — возвращаемся к списку раздела
    const root = '/' + (loc.pathname.split('/')[1] || '')
    if (root !== loc.pathname) nav(root === '/' ? '/' : root)
  }
  return (
    <div className={'lang-switch' + (compact ? ' compact' : '')} role="group" aria-label="Язык словаря">
      {LANGS.map((l) => (
        <button key={l.code} className={l.code === cur ? 'on' : ''} aria-pressed={l.code === cur} onClick={() => go(l.code)} title={l.code === 'de' ? 'Немецкий словарь' : 'Английский словарь'}>
          <b className={'lang-badge lang-' + l.code}>{l.short}</b>
          {!compact && <span>{l.name}</span>}
        </button>
      ))}
    </div>
  )
}

// Разделы сайта. У каждого свой цвет значка — по нему раздел узнаётся сразу,
// и он одинаковый в боковом меню, на главной и в нижнем меню телефона.
export const NAV = [
  { to: '/words', label: 'Словарь', hint: 'Все слова с переводом и звуком', icon: 'book', sec: 'words' },
  { to: '/rules', label: 'Правила', hint: 'Грамматика по папкам', icon: 'rule', sec: 'rules' },
  { to: '/films', label: 'Файлы', hint: 'Презентации, PDF, аудио, ссылки', icon: 'folder', sec: 'films' },
  { to: '/cards', label: 'Карточки', hint: 'Наборы для заучивания', icon: 'cards', sec: 'cards' },
]

function sectionOf(path: string) {
  return NAV.find((x) => path.startsWith(x.to))?.sec || 'home'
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
  const stopActing = () => {
    document.cookie = 'vs_act=; Max-Age=0; path=/'
    location.href = '/admin'
  }
  const logout = async () => {
    if (me.actingAs) return stopActing()
    await api('/auth/logout', { body: {} }).catch(() => {})
    setToken()
    location.href = '/'
  }
  const name = me.user.name || me.user.login
  const sec = sectionOf(loc.pathname)
  return (
    <div className="shell" data-sec={sec}>
      <a className="skip" href="#main">
        Перейти к содержимому
      </a>
      <aside className="side" aria-label="Меню сайта">
        <NavLink to="/" className="brand" aria-label="Словарик, на главную">
          <i /> <span>Словарик</span>
        </NavLink>
        <LangSwitch />
        <button className="side-search" onClick={() => setSearch(true)} aria-label="Поиск по всем разделам">
          <Icon name="search" /> <span>Поиск</span> <kbd>Ctrl K</kbd>
        </button>
        <nav className="side-nav" aria-label="Разделы">
          <NavLink to="/" end className="sec-home">
            <b className="sec-ico">
              <Icon name="home" />
            </b>
            <span>Главная</span>
          </NavLink>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={'sec-' + n.sec}>
              <b className="sec-ico">
                <Icon name={n.icon} />
              </b>
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="side-foot">
          <NavLink to="/profile" className="side-link">
            <Icon name="settings" /> <span>Настройки</span>
          </NavLink>
          {me.user.is_admin ? (
            <NavLink to="/admin" className="side-link">
              <Icon name="shield" /> <span>Админка</span>
            </NavLink>
          ) : null}
          <div className="side-user">
            <span className="avatar" aria-hidden="true">
              {name.slice(0, 1).toUpperCase()}
            </span>
            <span className="side-name">{name}</span>
            <button className="btn ghost sm icon" onClick={logout} aria-label="Выйти" title="Выйти">
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </aside>

      <header className="mtop">
        <NavLink to="/" className="brand" aria-label="Словарик, на главную">
          <i /> <span>Словарик</span>
        </NavLink>
        <LangSwitch compact />
        <button className="btn mtop-search" onClick={() => setSearch(true)} aria-label="Поиск по всем разделам">
          <Icon name="search" /> <span>Поиск</span>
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
      </header>

      <main className="main" id="main">
        {me.actingAs && (
          <div className="acting" role="status">
            <Icon name="user" />
            <span>
              Вы в аккаунте <b>{name}</b> с полным доступом: всё, что вы меняете, меняется у него.
            </span>
            <button className="btn sm primary" onClick={stopActing}>
              Вернуться в свой аккаунт
            </button>
          </div>
        )}
        <div className="route" key={loc.pathname.split('/').slice(0, 3).join('/')}>
          {children}
        </div>
      </main>
      <nav className="mobile-nav" aria-label="Разделы">
        <NavLink to="/" end className="sec-home">
          <b className="sec-ico">
            <Icon name="home" />
          </b>
          Главная
        </NavLink>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className={'sec-' + n.sec}>
            <b className="sec-ico">
              <Icon name={n.icon} />
            </b>
            {n.label}
          </NavLink>
        ))}
      </nav>
      {search && <SearchPalette onClose={() => setSearch(false)} onGo={(p) => (setSearch(false), nav(p))} />}
    </div>
  )
}
