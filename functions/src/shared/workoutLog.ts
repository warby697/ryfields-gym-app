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
