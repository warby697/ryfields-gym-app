import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { queueEmail } from '../../functions/lib/shared/emailOutbox.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// Hourly: nudge people whose free week is about to end, and thank the ones whose
// week has just ended. Each email has a fixed id per person, so running this twice,
// or a run overlapping another, can never send the same reminder twice.
export const config = { schedule: '0 * * * *' }

const DAY = 86400000
const PAID = ['active', 'payment_failed', 'pending_payment', 'suspended']
const when = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' })

export default async () => {
  const db = getFirestore(), now = Date.now()
  const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')
  // One range on one field, so no index is needed. Anything between 3 days ago
  // and 2 days ahead is either ending soon or recently ended.
  const near = await db.collection('members').where('trialEndsAt', '>=', Timestamp.fromMillis(now - 3 * DAY)).where('trialEndsAt', '<=', Timestamp.fromMillis(now + 2 * DAY)).get()
  let ending = 0, ended = 0
  for (const member of near.docs) {
    if (PAID.includes(String(member.get('membershipStatus') || ''))) continue
    const endsMs = member.get('trialEndsAt')?.toMillis?.() || 0, to = String(member.get('email') || '')
    if (!endsMs || !to) continue
    const common = { to, firstName: String(member.get('firstName') || ''), variables: { endsOn: when(endsMs), link: base } }
    if (endsMs > now) { await queueEmail(db, `trial-ending-${member.id}`, { kind: 'trial_ending', ...common }); ending++ }
    else { await queueEmail(db, `trial-ended-${member.id}`, { kind: 'trial_ended', ...common }); ended++ }
  }
  if (ending || ended) console.log('Trial reminders queued', { ending, ended })
}
