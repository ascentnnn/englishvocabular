// Какой словарь сейчас открыт: английский или немецкий.
// «Открывать по умолчанию» хранится в настройках браузера (prefs.defaultLang),
// а переключатель в меню меняет язык для этой вкладки (sessionStorage).
import { getPrefs } from './prefs'

export type Lang = 'en' | 'de'
const KEY = 'cur-lang'

export const LANGS: { code: Lang; short: string; name: string; adj: string }[] = [
  { code: 'en', short: 'EN', name: 'English', adj: 'английский' },
  { code: 'de', short: 'DE', name: 'Deutsch', adj: 'немецкий' },
]

export function getLang(): Lang {
  try {
    const s = sessionStorage.getItem(KEY)
    if (s === 'en' || s === 'de') return s
  } catch {}
  return getPrefs().defaultLang
}

export function setLang(l: Lang) {
  try {
    sessionStorage.setItem(KEY, l)
  } catch {}
  document.documentElement.dataset.lang = l
  window.dispatchEvent(new Event('lang'))
}

export const isDe = () => getLang() === 'de'
/** «по-английски» / «по-немецки» */
export const poLang = (l: Lang = getLang()) => (l === 'de' ? 'по-немецки' : 'по-английски')
export const langAdj = (l: Lang = getLang()) => (l === 'de' ? 'немецкий' : 'английский')
export const langGen = (l: Lang = getLang()) => (l === 'de' ? 'немецкое' : 'английское')

if (typeof document !== 'undefined') document.documentElement.dataset.lang = getLang()
