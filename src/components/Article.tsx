// Артикль немецкого существительного цветом: der — синий, die — красный, das — зелёный, die (мн.) — серый.
// Так род запоминается глазами, как в учебниках.
const ART: Record<string, string> = { m: 'der', f: 'die', n: 'das', pl: 'die' }

export function Article({ g }: { g?: string | null }) {
  if (!g || !ART[g]) return null
  return (
    <span className={'art art-' + g} title={{ m: 'мужской род', f: 'женский род', n: 'средний род', pl: 'только множественное число' }[g]}>
      {ART[g]}{' '}
    </span>
  )
}
