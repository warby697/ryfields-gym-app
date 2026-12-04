import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { queueEmail } from '../../functions/lib/shared/emailOutbox.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// Hourly: the £20 family rate only stands while the member it sits under is paying.
// When that member has cancelled, the family membership is set to stop at the end of
// the month already paid (no more charges), and the family member is emailed an offer
// to take their own membership. When Stripe then ends the subscription, the normal
// webhook marks them cancelled. Each person is only ever handled once.
export const config = { schedule: '15 * * * *' }

const LIVE = ['active', 'payment_failed']
const when = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' })
const alertTo = () => process.env.LEAD_ALERT_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || 'ryfieldsgym@gmail.com'

export default async () => {
  const db = getFirestore(), key = process.env.STRIPE_SECRET_KEY?.trim()
  const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')
  const family = await db.collection('members').where('membershipTypeId', 'in', ['family', 'family_plus']).get()
  let handled = 0
  for (const m of family.docs) {
    if (!LIVE.includes(String(m.get('membershipStatus') || '')) || m.get('familyPayerLeftAt')) continue
    const payerId = String(m.get('linkedAdultMemberId') || '')
    const payer = payerId ? await db.collection('members').doc(payerId).get() : null
    if (payer?.exists && LIVE.concat(['suspended', 'pending_payment']).includes(String(payer.get('membershipStatus') || ''))) continue

    const name = `${m.get('firstName') || ''} ${m.get('lastName') || ''}`.trim()
    let endsMs = 0, note = ''
    const subId = String(m.get('stripeSubscriptionId') || '')
    if (m.get('paymentProvider') === 'stripe' && subId && key) {
      const res = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'cancel_at_period_end=true' })
      const sub = await res.json() as { current_period_end?: number; items?: { data?: { current_period_end?: number }[] }; error?: { message?: string } }
      if (!res.ok) { console.error('family-check: stripe refused', m.id, sub.error?.message); continue }
      endsMs = 1000 * Number(sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? 0)
    } else {
      note = 'Not on a Stripe card subscription, so it needs stopping by hand.'
    }
    const endsOn = endsMs ? when(endsMs) : ''
    await m.ref.update({ familyPayerLeftAt: FieldValue.serverTimestamp(), familyEndsOn: endsMs ? new Date(endsMs).toISOString().slice(0, 10) : null, needsReview: true, reviewReason: `Family membership: the member it sits under has left.${note ? ' ' + note : ''}`, updatedAt: FieldValue.serverTimestamp() })
    await m.ref.collection('statusHistory').add({ from: String(m.get('membershipStatus')), to: String(m.get('membershipStatus')), reason: `Paying member left; family membership set to end${endsOn ? ' on ' + endsOn : ''}.`, source: 'family_check', effectiveAt: FieldValue.serverTimestamp() })
    const to = m.get('ownEmail') ? String(m.get('email') || '') : String(m.get('guardianEmail') || m.get('email') || '')
    await queueEmail(db, `family-payer-left-${m.id}`, { kind: 'family_payer_left', to, firstName: String(m.get('firstName') || ''), signoff: 'Paul & Becky', variables: {
      payerName: payer?.exists ? String(payer.get('firstName') || '') : '', endsOn, appLink: `${base}/`,
    } }).catch(() => {})
    await queueEmail(db, `family-payer-left-alert-${m.id}`, { kind: 'urgent_notice' as never, to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
      subject: `Family member affected: ${name}`,
      message: `${name} (${m.get('memberNumber') || ''}) was on a family membership under someone who has now left. ${endsOn ? `Their family membership stops on ${endsOn}; they have been emailed an offer to take their own.` : note}`,
    } }).catch(() => {})
    handled++
  }
  console.log(`family-check: ${handled} family membership(s) handled`)
}
