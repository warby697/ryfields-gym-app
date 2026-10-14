// Lynda Murawski's Direct Debit was set up to collect £250 every month instead of
// once a year, because the code that creates them had monthly hard coded. She paid
// twice before anyone noticed.
//
// This stops the monthly one and puts a proper yearly one in its place, starting a
// year after her first payment cleared, so she keeps her membership and is not
// charged again until then.
//
// Run it through Netlify so the GoCardless key comes from the site settings and is
// never printed or written down:
//   netlify dev:exec -- node scripts/fix-annual-direct-debit.mjs
//   netlify dev:exec -- node scripts/fix-annual-direct-debit.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
const MEMBER = 'RYF-1196'
const NEXT_PAYMENT_ON = '2027-08-28' // a year after her first collection, keeping her usual 28th

const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '')
if (!token) { console.error('No GoCardless key in the environment. Run this through `netlify dev:exec`.'); process.exit(1) }
const live = token.startsWith('live_') ? true : token.startsWith('sandbox_') ? false
  : String(process.env.GOCARDLESS_ENVIRONMENT || 'live').trim().toLowerCase() === 'live'
const base = live ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'

async function gc(path, { method = 'GET', body, idempotencyKey } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06',
      'Content-Type': 'application/json', Accept: 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json.error?.message || json)}`)
  const key = Object.keys(json).find(k => k !== 'meta')
  return key ? json[key] : json
}

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const found = await db.collection('members').where('memberNumber', '==', MEMBER).limit(1).get()
if (found.empty) { console.error(`No member ${MEMBER}`); process.exit(1) }
const member = found.docs[0]
const subscriptionId = String(member.get('gocardlessSubscriptionId') || '')
const mandateId = String(member.get('gocardlessMandateId') || '')
const money = v => `£${(Number(v || 0) / 100).toFixed(2)}`

const subscription = await gc(`/subscriptions/${subscriptionId}`)
console.log(`${member.get('firstName')} ${member.get('lastName')} (${MEMBER})`)
console.log(`   subscription ${subscription.id}: ${money(subscription.amount)} every ${subscription.interval} ${subscription.interval_unit}, status ${subscription.status}`)
const upcoming = (subscription.upcoming_payments || []).slice(0, 4)
console.log(`   next collections if nothing changes: ${upcoming.length ? upcoming.map(p => `${p.charge_date} ${money(p.amount)}`).join(', ') : 'none listed'}`)

const payments = await gc(`/payments?subscription=${subscriptionId}&limit=50`)
console.log(`   payments so far: ${payments.map(p => `${p.charge_date} ${money(p.amount)} ${p.status}`).join(' | ')}`)
const pending = payments.filter(p => ['pending_submission', 'submitted', 'pending_customer_approval'].includes(p.status))
console.log(`   not yet collected: ${pending.length ? pending.map(p => `${p.charge_date} ${money(p.amount)} (${p.id})`).join(', ') : 'none'}`)

console.log(`\nWHAT THIS WILL DO:`)
console.log(`   cancel the monthly subscription, and any payment it has raised but not yet taken`)
console.log(`   create a yearly one for ${money(subscription.amount)}, first collection ${NEXT_PAYMENT_ON}`)
if (!apply) { console.log('\nReport only. Add `apply` to do it.'); process.exit(0) }

for (const payment of pending) {
  await gc(`/payments/${payment.id}/actions/cancel`, { method: 'POST', body: { data: {} } })
  console.log(`   cancelled the payment due ${payment.charge_date}`)
}
if (!['cancelled', 'finished'].includes(subscription.status)) {
  await gc(`/subscriptions/${subscriptionId}/actions/cancel`, { method: 'POST', body: { data: {} } })
  console.log('   monthly subscription cancelled')
}

const yearly = await gc('/subscriptions', {
  method: 'POST', idempotencyKey: `${MEMBER}-annual-v1`,
  body: {
    subscriptions: {
      amount: subscription.amount, currency: 'GBP', name: 'Annual Membership',
      interval_unit: 'yearly', interval: 1, start_date: NEXT_PAYMENT_ON,
      retry_if_possible: true, metadata: { member_id: member.id },
      links: { mandate: mandateId },
    },
  },
})
console.log(`   yearly subscription created: ${yearly.id}, first collection ${NEXT_PAYMENT_ON}`)

await member.ref.update({
  gocardlessSubscriptionId: yearly.id,
  directDebitStartsOn: NEXT_PAYMENT_ON,
  updatedAt: FieldValue.serverTimestamp(),
})
await db.collection('subscriptions').doc(yearly.id).set({
  provider: 'gocardless', providerSubscriptionId: yearly.id, memberId: member.id,
  mandateId, membershipTypeId: 'annual', status: yearly.status || 'pending',
  amountMinor: subscription.amount, currency: 'GBP', interval: 'yearly',
  replaces: subscriptionId, createdAt: FieldValue.serverTimestamp(),
}, { merge: true })
await db.collection('subscriptions').doc(subscriptionId).set({ status: 'cancelled', replacedBySubscriptionId: yearly.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
await member.ref.collection('notes').add({
  body: `Direct Debit was set up monthly by mistake and took £250 twice. Monthly subscription cancelled and replaced with a yearly one (${yearly.id}), first collection ${NEXT_PAYMENT_ON}. Paul refunding the second payment by hand.`,
  source: 'annual_dd_fix', createdAt: FieldValue.serverTimestamp(),
})
console.log('\nDone. Her membership stands, and nothing comes out again until ' + NEXT_PAYMENT_ON + '.')
