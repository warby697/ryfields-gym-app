// Helpers for the member workout log.

export type LoggedSet = { weight: number | null; reps: number | null }

// Today's date in the gym's time zone, as 2026-11-15.
export function londonDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

// Keeps the sets in order, rounds weights to a quarter, and drops trailing sets with nothing in them.
export function cleanSets(sets: Array<{ weight?: number | null; reps?: number | null }>): LoggedSet[] {
  const cleaned = sets.map(set => ({
    weight: typeof set.weight === 'number' && Number.isFinite(set.weight) ? Math.round(set.weight * 4) / 4 : null,
    reps: typeof set.reps === 'number' && Number.isFinite(set.reps) ? Math.round(set.reps) : null,
  }))
  while (cleaned.length && cleaned[cleaned.length - 1]!.weight === null && cleaned[cleaned.length - 1]!.reps === null) cleaned.pop()
  return cleaned
}

// Swapping one exercise for another inside a member's plan. The plan remembers what each
// swapped exercise replaced, so the original can be put back later.
export type PlanDay = { day: string; title: string; mobility?: string[]; exercises: string[]; swaps?: Array<{ now: string; was: string }> }
export type PlanLike = { days: PlanDay[] } & Record<string, unknown>

export function swapExercise<T extends PlanLike>(plan: T, dayName: string, from: string, to: string): T {
  const target = to.trim().replace(/\s+/g, ' ')
  if (!target) throw new Error('Type the exercise you want instead.')
  const days = plan.days.map(day => ({ ...day, exercises: [...day.exercises], swaps: [...(day.swaps || [])] }))
  const day = days.find(item => item.day === dayName)
  if (!day) throw new Error('That day is not in the plan.')
  const at = day.exercises.indexOf(from)
  if (at < 0) throw new Error('That exercise is not in the plan any more.')
  if (day.exercises.some((exercise, index) => index !== at && exercise.toLowerCase() === target.toLowerCase())) throw new Error('That exercise is already on this day.')
  const link = day.swaps.find(swap => swap.now === from)
  const original = link?.was || from
  day.swaps = day.swaps.filter(swap => swap.now !== from)
  day.exercises[at] = target
  if (target.toLowerCase() !== original.toLowerCase()) day.swaps.push({ now: target, was: original })
  else day.exercises[at] = original
  return { ...plan, days }
}

// How this session compares with the one before: heavier top set, or more reps at the same weight.
export function progressSince(previous: LoggedSet[], current: LoggedSet[]): 'up' | 'same' | 'down' | null {
  const best = (sets: LoggedSet[]) => sets.reduce<LoggedSet | null>((top, set) => {
    if (set.weight === null && set.reps === null) return top
    if (!top) return set
    const a = set.weight ?? 0, b = top.weight ?? 0
    return a > b || (a === b && (set.reps ?? 0) > (top.reps ?? 0)) ? set : top
  }, null)
  const before = best(previous), now = best(current)
  if (!before || !now) return null
  const w1 = before.weight ?? 0, w2 = now.weight ?? 0
  if (w2 !== w1) return w2 > w1 ? 'up' : 'down'
  const r1 = before.reps ?? 0, r2 = now.reps ?? 0
  return r2 === r1 ? 'same' : r2 > r1 ? 'up' : 'down'
}
