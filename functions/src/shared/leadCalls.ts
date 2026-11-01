// The call list. Every open lead has a "next call" time; when it passes, the lead
// shows on the caller's "To call" list. What happens after a call is decided here,
// so the caller only taps what happened and never has to think about dates.

export const CALL_OUTCOMES = ['no_answer', 'callback', 'booked', 'starting_trial', 'not_interested'] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

export const MAX_NO_ANSWERS = 3
const DAY = 86400000

// The start of a day in London, "days" from now, so a callback appears first thing
// that morning rather than at whatever time of day it was logged.
export function londonDayStart(now: number, days: number): number {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(now + days * DAY))
  return Date.parse(`${key}T00:00:00Z`)
}

export type CallUpdate = { status?: string; nextCallAt: number | null; callAttempts: number; note: string }

const label = (days: number) => (days === 1 ? 'tomorrow' : days === 3 ? 'in 3 days' : days === 7 ? 'next week' : `in ${days} days`)

export function callOutcomeUpdate(current: { status: string; callAttempts: number }, outcome: CallOutcome, days: number, now: number): CallUpdate {
  // Someone on their free week stays "On trial" whatever was said on the phone.
  const stay = (status: string) => (current.status === 'trial' ? 'trial' : status)
  switch (outcome) {
    case 'no_answer': {
      const attempts = current.callAttempts + 1
      if (attempts >= MAX_NO_ANSWERS) return { status: 'lost', nextCallAt: null, callAttempts: attempts, note: `Called, no answer (${attempts} tries). Closed for now.` }
      return { nextCallAt: londonDayStart(now, 1), callAttempts: attempts, note: `Called, no answer (try ${attempts} of ${MAX_NO_ANSWERS}). Try again tomorrow.` }
    }
    case 'callback':
      return { status: stay('contacted'), nextCallAt: londonDayStart(now, days), callAttempts: 0, note: `Spoke to them. Call back ${label(days)}.` }
    case 'booked':
      return { status: stay('booked'), nextCallAt: londonDayStart(now, 2), callAttempts: 0, note: 'Spoke to them. They have booked a visit.' }
    case 'starting_trial':
      return { status: stay('contacted'), nextCallAt: londonDayStart(now, 3), callAttempts: 0, note: 'Spoke to them. They are going to start their free week.' }
    case 'not_interested':
      return { status: 'lost', nextCallAt: null, callAttempts: current.callAttempts, note: 'Spoke to them. Not interested.' }
  }
}

// Who is due: an open lead whose next call time has passed, and who has not asked
// us to stop. Oldest first, so whoever has waited longest is at the top.
export function isDue(lead: { status: string; optedOut: boolean; nextCallAt: number | null }, now: number): boolean {
  return Boolean(lead.nextCallAt) && (lead.nextCallAt as number) <= now && !['joined', 'lost'].includes(lead.status) && !lead.optedOut
}
