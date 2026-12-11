// Настройки внешнего вида и звука. Хранятся в браузере (на каждом устройстве свои).
export type Prefs = { theme: 'light' | 'dark' | 'auto'; accent: 'blue' | 'green' | 'orange' | 'violet' | 'pink'; voice: 'uk' | 'us'; defaultLang: 'en' | 'de' }
const KEY = 'prefs-v1'
const DEF: Prefs = { theme: 'light', accent: 'blue', voice: 'uk', defaultLang: 'en' }

export function getPrefs(): Prefs {
  try {
    return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    return DEF
  }
}

export function applyPrefs(p = getPrefs()) {
  const el = document.documentElement
  const dark = p.theme === 'dark' || (p.theme === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
  el.dataset.theme = dark ? 'dark' : 'light'
  el.dataset.accent = p.accent
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0b0d10' : '#f2f3f5')
}

export function setPrefs(patch: Partial<Prefs>) {
  const next = { ...getPrefs(), ...patch }
  localStorage.setItem(KEY, JSON.stringify(next))
  // плавная смена темы
  document.documentElement.classList.add('theming')
  applyPrefs(next)
  setTimeout(() => document.documentElement.classList.remove('theming'), 450)
  window.dispatchEvent(new Event('prefs'))
  return next
}

export function defaultVoice(): 'uk' | 'us' {
  return getPrefs().voice
}

if (typeof window !== 'undefined') {
  applyPrefs()
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyPrefs())
}
