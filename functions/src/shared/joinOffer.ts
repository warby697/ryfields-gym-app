// The public join page (app.ryfieldsgym.com/join): what it offers, and the look-round slots.
//
// Everything here can be changed without a code change by editing the
// systemConfig/joinOffer document. Anything missing from it falls back to these defaults.

export type VisitSlot = { day: number; time: string } // day: 0 Sunday ... 6 Saturday, time: 'HH:MM' London time

export type JoinOffer = {
  // What the joiner pays today by card, in pence. Covers them until the first Direct Debit.
  depositMinor: number
  // The date the first Direct Debit is taken (YYYY-MM-DD).
  firstPaymentDate: string
  // The member count the counter on the page is heading for.
  target: number
  // The plans offered on the page, in order. Teen is left out: it sits under an adult.
  plans: string[]
  // Look rounds: two fixed times a week when Paul can be in. Booking only.
  visitSlots: VisitSlot[]
  visitCapacity: number
  // How many weeks ahead people can book a look round.
  visitWeeksAhead: number
  // Switched off, the page still shows prices and hours but stops taking money.
  open: boolean
}

export const DEFAULT_JOIN_OFFER: JoinOffer = {
  depositMinor: 500,
  firstPaymentDate: '2027-01-05',
  target: 200,
  plans: ['gym', 'gym_plus', 'annual'],
  visitSlots: [{ day: 2, time: '10:00' }, { day: 6, time: '10:00' }],
  visitCapacity: 4,
  visitWeeksAhead: 3,
  open: true,
}

export function joinOfferFrom(data: Record<string, unknown> | undefined): JoinOffer {
  const d = data || {}
  const slots = Array.isArray(d.visitSlots)
    ? (d.visitSlots as unknown[]).filter((slot): slot is VisitSlot => {
      const s = slot as VisitSlot
      return Number.isInteger(s?.day) && s.day >= 0 && s.day <= 6 && /^\d{2}:\d{2}$/.test(String(s?.time || ''))
    })
    : []
  return {
    depositMinor: Number.isInteger(d.depositMinor) && Number(d.depositMinor) >= 100 ? Number(d.depositMinor) : DEFAULT_JOIN_OFFER.depositMinor,
    firstPaymentDate: /^\d{4}-\d{2}-\d{2}$/.test(String(d.firstPaymentDate || '')) ? String(d.firstPaymentDate) : DEFAULT_JOIN_OFFER.firstPaymentDate,
    target: Number.isInteger(d.target) && Number(d.target) > 0 ? Number(d.target) : DEFAULT_JOIN_OFFER.target,
    plans: Array.isArray(d.plans) && d.plans.length ? (d.plans as unknown[]).map(String) : DEFAULT_JOIN_OFFER.plans,
    visitSlots: slots.length ? slots : DEFAULT_JOIN_OFFER.visitSlots,
    visitCapacity: Number.isInteger(d.visitCapacity) && Number(d.visitCapacity) > 0 ? Number(d.visitCapacity) : DEFAULT_JOIN_OFFER.visitCapacity,
    visitWeeksAhead: Number.isInteger(d.visitWeeksAhead) && Number(d.visitWeeksAhead) > 0 ? Math.min(8, Number(d.visitWeeksAhead)) : DEFAULT_JOIN_OFFER.visitWeeksAhead,
    open: d.open !== false,
  }
}

// The London offset (in minutes ahead of UTC) at a given moment: 0 in winter, 60 in summer.
function londonOffsetMinutes(atMs: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(atMs))
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return Math.round((asUtc - Math.floor(atMs / 60000) * 60000) / 60000)
}

// A London wall-clock date and time as a real moment.
export function londonMoment(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y!, m! - 1, d!, hh!, mm!)
  return guess - londonOffsetMinutes(guess) * 60000
}

const londonDate = (atMs: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(atMs))

// The upcoming look-round times. Nothing in the next three hours, so Paul always
// has warning; nothing past the booking window.
export function upcomingVisitSlots(offer: Pick<JoinOffer, 'visitSlots' | 'visitWeeksAhead'>, now: number): number[] {
  const out: number[] = []
  const days = offer.visitWeeksAhead * 7
  for (let i = 0; i <= days; i++) {
    const date = londonDate(now + i * 86400000)
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
    for (const slot of offer.visitSlots) {
      if (slot.day !== weekday) continue
      const at = londonMoment(date, slot.time)
      if (at > now + 3 * 3600000) out.push(at)
    }
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

export const formatLondon = (atMs: number) => new Date(atMs).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/:00(?=\s?[ap]m)/i, '').replace(/\s([ap]m)/i, '$1')

export const formatDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })

// Whole years old on a given day.
export function ageOn(dob: string, now: number): number {
  const [y, m, d] = dob.split('-').map(Number)
  const today = new Date(now)
  let age = today.getUTCFullYear() - y!
  if (today.getUTCMonth() + 1 < m! || (today.getUTCMonth() + 1 === m! && today.getUTCDate() < d!)) age--
  return age
}
