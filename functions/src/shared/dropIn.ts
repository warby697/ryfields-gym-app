import { randomBytes, timingSafeEqual } from 'node:crypto'
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore'
import { z } from 'zod'
import { queueEmail } from './emailOutbox.js'
import { formatLondon } from './joinOffer.js'
import { DEFAULT_PRICES, loadPrices, planPrice, pounds } from './pricing.js'
import { saveLead } from './leads.js'
import { titleCaseName } from './text.js'

// Drop-in classes from the website: pick a class, give a name, pay the drop-in price, booked.
// No app, no account. The booking goes on the class register like any other,
// marked as a paid drop-in. Members book with their credits in the app instead.

export const DROP_IN_MINOR = DEFAULT_PRICES.dropInMinor

export class DropInError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const alertTo = () => process.env.LEAD_ALERT_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || 'ryfieldsgym@gmail.com'
const baseOf = (base: string) => base.replace(/\/$/, '')
const sameToken = (stored: unknown, given: unknown) => {
  const a = Buffer.from(String(stored || '')), b = Buffer.from(String(given || ''))
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b)
}

async function stripe<T>(key: string, path: string, form?: URLSearchParams): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, { method: form ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: form?.toString() })
  const json = await res.json() as T & { error?: { message?: string } }
  if (!res.ok) { console.error('Stripe', path, json.error?.message); throw new DropInError('The card payment would not open. Please try again in a minute.', 502) }
  return json
}

// Whether the website can sell a £5 place on this class right now.
export function dropInProblem(s: { status?: unknown; creditExempt?: unknown; startsAt: number; capacity: number; booked: number }, now: number): string | null {
  if (s.status !== 'scheduled') return 'This class is not running.'
  if (s.creditExempt === true) return 'This is a ticketed event. Get tickets in the app.'
  if (s.startsAt <= now) return 'This class has already started.'
  if (s.capacity && s.booked >= s.capacity) return 'Sorry, this class is full.'
  return null
}

export const dropInSchema = z.object({
  sessionId: z.string().min(1).max(200).regex(/^[^/]+$/),
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
})

export async function startDropIn(db: Firestore, raw: unknown, deps: { base: string; stripeKey: string; now: number; embedded: boolean }) {
  const parsed = dropInSchema.safeParse(raw)
  if (!parsed.success) throw new DropInError('Please give your first and last name.')
  const session = await db.collection('classSessions').doc(parsed.data.sessionId).get()
  if (!session.exists) throw new DropInError('We could not find that class.', 404)
  const startsAt = (session.get('startsAt') as Timestamp).toMillis()
  const problem = dropInProblem({ status: session.get('status'), creditExempt: session.get('creditExempt'), startsAt, capacity: Number(session.get('capacity') || 0), booked: Number(session.get('bookedCount') || 0) }, deps.now)
  if (problem) throw new DropInError(problem, 409)
  const className = String(session.get('nameSnapshot') || 'Class'), when = formatLondon(startsAt)
  const token = randomBytes(18).toString('hex'), ref = db.collection('dropIns').doc()
  const firstName = titleCaseName(parsed.data.firstName), lastName = titleCaseName(parsed.data.lastName)
  await ref.create({ token, status: 'checkout', sessionId: session.id, className, startsAt: Timestamp.fromMillis(startsAt), location: String(session.get('locationSnapshot') || 'Ryfields Gym'), firstName, lastName, amountMinor: DROP_IN_MINOR, createdAt: FieldValue.serverTimestamp() })
  const base = baseOf(deps.base), back = `${base}/home/classes/booked/?d=${ref.id}&t=${token}&session_id={CHECKOUT_SESSION_ID}`
  const form = new URLSearchParams({
    mode: 'payment',
    ...(deps.embedded ? { ui_mode: 'embedded', return_url: back } : { success_url: back, cancel_url: `${base}/home/classes/` }),
    'phone_number_collection[enabled]': 'true',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': String(DROP_IN_MINOR),
    'line_items[0][price_data][product_data][name]': `${className}: drop-in`,
    'line_items[0][price_data][product_data][description]': `${when}, for ${firstName} ${lastName}`,
    'payment_intent_data[description]': `Drop-in: ${className}, ${when} (${firstName} ${lastName})`,
    'metadata[kind]': 'drop_in', 'metadata[drop_in_id]': ref.id,
    'payment_intent_data[metadata][kind]': 'drop_in', 'payment_intent_data[metadata][drop_in_id]': ref.id,
    expires_at: String(Math.floor(deps.now / 1000) + 31 * 60),
    'custom_text[submit][message]': 'Your place is booked as soon as you pay. Adults only; for under 18s ring 07868 306736.',
  })
  const checkout = await stripe<{ id: string; url?: string; client_secret?: string }>(deps.stripeKey, '/checkout/sessions', form)
  await ref.update({ stripeSessionId: checkout.id })
  return { clientSecret: checkout.client_secret || null, url: checkout.url || null }
}

type Session = { id: string; status?: string; payment_status?: string; amount_total?: number; payment_intent?: string | null; customer_details?: { email?: string | null; phone?: string | null } | null }

export async function fetchCheckout(stripeKey: string, sessionId: string): Promise<Session | null> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null
  return stripe<Session>(stripeKey, `/checkout/sessions/${encodeURIComponent(sessionId)}`).catch(() => null)
}

// Paid: put them on the register. Runs from the "booked" page and from Stripe's
// webhook, whichever comes first; the second does nothing.
export async function completeDropIn(db: Firestore, id: string, checkout: Session, deps: { base: string }) {
  if (checkout.status !== 'complete' || checkout.payment_status !== 'paid') throw new DropInError('Your payment has not gone through yet.', 402)
  const ref = db.collection('dropIns').doc(id)
  const first = await ref.get()
  if (!first.exists) throw new DropInError('We could not find that booking.', 404)
  if (first.get('stripeSessionId') !== checkout.id) throw new DropInError('That payment does not match this booking.', 409)
  if (first.get('status') !== 'checkout') return
  const d = first.data()!
  const email = String(checkout.customer_details?.email || '').trim().toLowerCase(), phone = String(checkout.customer_details?.phone || '').trim()
  const sessionRef = db.collection('classSessions').doc(String(d.sessionId)), bookingId = `dropin_${id}`
  const outcome = await db.runTransaction(async tx => {
    const [fresh, session] = await Promise.all([tx.get(ref), tx.get(sessionRef)])
    if (fresh.get('status') !== 'checkout') return 'done' as const
    // The class was cancelled while they were paying: no place, and Paul refunds.
    if (!session.exists || session.get('status') !== 'scheduled') {
      tx.update(ref, { status: 'needs_refund', email, phone, paidAt: FieldValue.serverTimestamp(), paymentIntent: checkout.payment_intent || null })
      return 'cancelled' as const
    }
    // Two people paying for the last place at once: both are booked, Paul is told it is one over.
    const over = Number(session.get('capacity') || 0) > 0 && Number(session.get('bookedCount') || 0) >= Number(session.get('capacity'))
    tx.set(sessionRef.collection('bookings').doc(bookingId), {
      memberId: bookingId, memberName: `${d.firstName} ${d.lastName}`, memberNumber: `Drop-in, paid ${pounds(DROP_IN_MINOR)} online`, status: 'confirmed', position: null,
      usedCredit: false, dropIn: true, dropInId: id, email, phone, firstName: d.firstName, bookedAt: FieldValue.serverTimestamp(), source: 'website_drop_in',
    })
    tx.update(sessionRef, { bookedCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() })
    tx.update(ref, { status: 'booked', email, phone, paidAt: FieldValue.serverTimestamp(), paymentIntent: checkout.payment_intent || null, overCapacity: over })
    return over ? 'over' as const : 'booked' as const
  })
  if (outcome === 'done') return
  const when = formatLondon((d.startsAt as Timestamp).toMillis()), who = `${d.firstName} ${d.lastName}`

  await db.collection('payments').doc(String(checkout.payment_intent || checkout.id)).set({
    provider: 'stripe', providerPaymentId: String(checkout.payment_intent || checkout.id), checkoutSessionId: checkout.id, memberId: null, memberName: who,
    amountMinor: Number(checkout.amount_total || DROP_IN_MINOR), currency: 'GBP', status: 'confirmed', method: 'stripe', purpose: 'class_drop_in',
    classSessionId: d.sessionId, dropInId: id, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true })

  if (outcome === 'cancelled') {
    await queueEmail(db, `dropin-refund-${id}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
      subject: `Refund needed: ${who}, ${d.className}`,
      message: `${who} paid ${pounds(DROP_IN_MINOR)} to drop in to ${d.className} on ${when}, but the class had been cancelled by the time the payment went through.\n\nThey are not booked on. Please refund the ${pounds(DROP_IN_MINOR)} in Stripe and let them know.\n\nEmail: ${email}\nPhone: ${phone || 'not given'}`,
    } })
    return
  }

  // Someone who drops in is the warmest lead there is: they go on the Leads board.
  if (email && !(await db.collection('members').where('email', '==', email).limit(1).get()).size) {
    const existing = (await db.collection('leads').where('email', '==', email).limit(1).get()).docs[0]
    const leadRef = existing ? existing.ref : db.collection('leads').doc((await saveLead(db, { firstName: d.firstName, lastName: d.lastName, email, phone, source: 'website', formName: 'class drop-in' })).id)
    const lead = existing || await leadRef.get()
    if (!['joined'].includes(String(lead.get('status')))) await leadRef.update({
      status: 'booked', nextCallAt: Timestamp.fromMillis((d.startsAt as Timestamp).toMillis() + 86400000), updatedAt: FieldValue.serverTimestamp(),
      notes: FieldValue.arrayUnion({ at: Date.now(), by: 'classes page', text: `Paid ${pounds(DROP_IN_MINOR)} to drop in to ${d.className}, ${when}.` }),
    })
  }

  const prices = await loadPrices(db)
  if (email) await queueEmail(db, `dropin-booked-${id}`, { kind: 'drop_in_booked', to: email, firstName: String(d.firstName), signoff: 'Becky', variables: {
    paid: pounds(Number(checkout.amount_total || prices.dropInMinor)), gymFrom: pounds(planPrice(prices, 'gym')),
    className: String(d.className), when, location: String(d.location || 'Ryfields Gym'), join: `${baseOf(deps.base)}/join/#choose`,
  } })
  if (outcome === 'over') await queueEmail(db, `dropin-over-${id}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
    subject: `${d.className} on ${when} is one over`,
    message: `${who} paid for the last place at the same moment as someone else, so ${d.className} on ${when} now has one more booked than its capacity. They are both on the register.`,
  } })
}

export async function dropInStatus(db: Firestore, id: string, token: string) {
  const d = await db.collection('dropIns').doc(id).get()
  if (!d.exists || !sameToken(d.get('token'), token)) throw new DropInError('That link has expired. Give us a ring on 07868 306736.', 404)
  return {
    status: String(d.get('status')), firstName: String(d.get('firstName') || ''), className: String(d.get('className') || ''),
    when: formatLondon((d.get('startsAt') as Timestamp).toMillis()), location: String(d.get('location') || 'Ryfields Gym'), email: String(d.get('email') || ''),
  }
}
