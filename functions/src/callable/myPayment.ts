import { getFirestore } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { z } from 'zod'
import { goCardless, stripe } from '../shared/paymentProviders.js'

// "When is my next payment, and how do I pay?" for the member's own Membership card.
// Read only: asks GoCardless or Stripe live, so it is always right, and never
// changes anything. Anything that cannot be worked out comes back as null and the
// app simply leaves that line off.

const schema = z.object({ memberId: z.string().min(1) })

type Result = { method: string | null; nextDate: string | null; amountMinor: number | null }

const day = (d: Date) => d.toISOString().slice(0, 10)
const asDate = (v: unknown): Date | null => {
  if (!v) return null
  if (typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate()
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}

export const myNextPayment = onCall(async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in is required.')
  const parsed = schema.safeParse(request.data)
  if (!parsed.success) throw new HttpsError('invalid-argument', 'That request is not valid.')
  const snap = await getFirestore().collection('members').doc(parsed.data.memberId).get()
  const claimId = (request.auth.token as { memberId?: string }).memberId
  if (!snap.exists || (snap.get('authUid') !== request.auth.uid && claimId !== snap.id)) {
    throw new HttpsError('permission-denied', 'You can only see your own payments.')
  }
  const m = snap.data() || {}
  const provider = String(m.paymentProvider || '')
  const fallbackAmount = typeof m.priceMinor === 'number' ? m.priceMinor : null
  const out: Result = { method: null, nextDate: null, amountMinor: fallbackAmount }

  try {
    if (provider === 'gocardless' && m.gocardlessSubscriptionId) {
      out.method = 'Direct Debit'
      const sub = await goCardless<{ status: string; amount: number; upcoming_payments?: { charge_date: string; amount: number }[] }>(`/subscriptions/${m.gocardlessSubscriptionId}`)
      const next = sub.status === 'active' ? sub.upcoming_payments?.[0] : undefined
      if (next) { out.nextDate = next.charge_date; out.amountMinor = next.amount }
    } else if (provider === 'gocardless' || provider === 'l_and_z') {
      out.method = 'Direct Debit'
    } else if (provider === 'stripe' && m.stripeSubscriptionId) {
      out.method = 'Card'
      const sub = await stripe<{ status: string; current_period_end?: number; items?: { data?: { current_period_end?: number; price?: { unit_amount?: number } }[] } }>(`/subscriptions/${m.stripeSubscriptionId}`, undefined, 'GET')
      const item = sub.items?.data?.[0]
      const end = sub.current_period_end ?? item?.current_period_end
      if (['active', 'past_due', 'trialing'].includes(sub.status) && end) out.nextDate = day(new Date(end * 1000))
      if (typeof item?.price?.unit_amount === 'number') out.amountMinor = item.price.unit_amount
    } else if (provider === 'stripe') {
      out.method = 'Card'
    } else if (provider === 'cash') {
      out.method = 'Cash at the gym'
      const due = asDate(m.cashSchedule?.nextDueAt)
      if (due) out.nextDate = day(due)
    }
  } catch (error) {
    // A provider hiccup should not break the member's home screen.
    console.warn('myNextPayment lookup failed', snap.id, error instanceof Error ? error.message : error)
  }
  if (!out.nextDate && m.directDebitStartsOn) out.nextDate = String(m.directDebitStartsOn).slice(0, 10)
  return out
})
