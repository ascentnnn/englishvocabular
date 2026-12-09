// Статистика занятий по набору карточек. Хранится в браузере (localStorage):
// прогресс карточек (новое / учу / выучено) хранится на сервере, а здесь только
// история занятий, ошибки и результаты тестов.
export type SetStats = {
  days: Record<string, { ok: number; total: number }>
  miss: Record<string, number>
  tests: { t: number; pct: number }[]
  last?: { t: number; mode: string }
}

const key = (setId: string | number) => 'set-stats-v1-' + setId
const today = () => new Date().toLocaleDateString('sv-SE')

export function getStats(setId: string | number): SetStats {
  try {
    const s = JSON.parse(localStorage.getItem(key(setId)) || '')
    return { days: s.days || {}, miss: s.miss || {}, tests: s.tests || [], last: s.last }
  } catch {
    return { days: {}, miss: {}, tests: [] }
  }
}

function write(setId: string | number, s: SetStats) {
  const ds = Object.keys(s.days).sort()
  for (const d of ds.slice(0, Math.max(0, ds.length - 60))) delete s.days[d]
  s.tests = s.tests.slice(-20)
  try {
    localStorage.setItem(key(setId), JSON.stringify(s))
  } catch {}
  window.dispatchEvent(new CustomEvent('setstats', { detail: String(setId) }))
}

export function recordAnswer(setId: string | number | undefined, cardId: number, ok: boolean, mode: string) {
  if (setId == null) return
  const s = getStats(setId)
  const d = (s.days[today()] ||= { ok: 0, total: 0 })
  d.total++
  if (ok) d.ok++
  if (!ok) s.miss[cardId] = (s.miss[cardId] || 0) + 1
  else if (s.miss[cardId]) s.miss[cardId] = Math.max(0, s.miss[cardId] - 0.5)
  s.last = { t: Date.now(), mode }
  write(setId, s)
}

export function recordTest(setId: string | number | undefined, pct: number) {
  if (setId == null) return
  const s = getStats(setId)
  s.tests.push({ t: Date.now(), pct })
  s.last = { t: Date.now(), mode: 'test' }
  write(setId, s)
}

export function recordMatch(setId: string | number | undefined) {
  if (setId == null) return
  const s = getStats(setId)
  s.days[today()] ||= { ok: 0, total: 0 }
  s.last = { t: Date.now(), mode: 'match' }
  write(setId, s)
}

/** Сколько дней подряд (включая сегодня или вчера) были занятия. */
export function streak(s: SetStats) {
  let n = 0
  const d = new Date()
  if (!s.days[d.toLocaleDateString('sv-SE')]) d.setDate(d.getDate() - 1)
  while (s.days[d.toLocaleDateString('sv-SE')]) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

export function lastDays(s: SetStats, n = 14) {
  const out: { day: string; label: string; ok: number; total: number }[] = []
  const d = new Date()
  d.setDate(d.getDate() - (n - 1))
  for (let i = 0; i < n; i++) {
    const k = d.toLocaleDateString('sv-SE')
    out.push({ day: k, label: d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }), ok: s.days[k]?.ok || 0, total: s.days[k]?.total || 0 })
    d.setDate(d.getDate() + 1)
  }
  return out
}
