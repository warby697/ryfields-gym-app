// Fills in "how they pay" for members who set a Direct Debit up through the app
// before it started recording that. Without it they read as having no way of
// paying, which is how a perfectly healthy member ends up on a chase list.
//
// Only stamps someone when GoCardless confirms a live subscription for them, so
// a blank field is never turned into a wrong answer.
//
//   node scripts/backfill-payment-provider.mjs           (report)
//   node scripts/backfill-payment-provider.mjs apply     (write)
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim()
if (!token) { console.error('Set GOCARDLESS_ACCESS_TOKEN first.'); process.exit(1) }
const base = token.startsWith('sandbox_') ? 'https://api-sandbox.gocardless.com' : 'https://api.gocardless.com'
const apply = process.argv.includes('apply')

const gc = async path => {
  const res = await fetch(base + path, { headers: {
    Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  return res.json()
}
const all = async name => {
  const out = []
  let after = ''
  for (let page = 0; page < 40; page++) {
    const data = await gc(`/${name}?limit=500${after ? `&after=${after}` : ''}`)
    out.push(...data[name])
    after = data.meta?.cursors?.after
    if (!after) break
  }
  return out
}

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()

const [customers, mandates, subscriptions] = await Promise.all([all('customers'), all('mandates'), all('subscriptions')])
const mandatesByCustomer = new Map()
for (const m of mandates) {
  if (!mandatesByCustomer.has(m.links.customer)) mandatesByCustomer.set(m.links.customer, [])
  mandatesByCustomer.get(m.links.customer).push(m)
}
const subsByMandate = new Map()
for (const s of subscriptions) {
  if (!subsByMandate.has(s.links.mandate)) subsByMandate.set(s.links.mandate, [])
  subsByMandate.get(s.links.mandate).push(s)
}
const liveSubsFor = customerId => (mandatesByCustomer.get(customerId) || [])
  .flatMap(m => (subsByMandate.get(m.id) || []).filter(s => s.status === 'active'))

const LIVE = ['active', 'payment_failed', 'pending_payment']
const blank = (await db.collection('members').get()).docs
  .filter(m => LIVE.includes(String(m.get('membershipStatus') || '')) && !m.get('paymentProvider'))

const money = v => `£${(Number(v || 0) / 100).toFixed(2)}`
const stamp = [], leave = []
for (const m of blank) {
  const email = String(m.get('email') || '').toLowerCase()
  const stored = String(m.get('gocardlessCustomerId') || '')
  const mine = customers.filter(c => c.id === stored || (email && String(c.email || '').toLowerCase() === email))
  const live = mine.flatMap(c => liveSubsFor(c.id))
  const who = `${m.get('memberNumber')} ${m.get('firstName')} ${m.get('lastName')}`
  if (live.length) stamp.push({ ref: m.ref, label: `${who} — ${money(live[0].amount)}/${live[0].interval_unit}` })
  else leave.push(`${who} — no live Direct Debit found, left blank`)
}

console.log(`Live members with no payment method recorded: ${blank.length}\n`)
console.log(`Confirmed on a live Direct Debit, will be marked (${stamp.length})`)
for (const s of stamp) console.log(`   ${s.label}`)
console.log(`\nLeft alone (${leave.length})`)
for (const l of leave) console.log(`   ${l}`)

if (!apply) { console.log('\nReport only. Add `apply` to write.'); process.exit(0) }
for (const s of stamp) await s.ref.update({ paymentProvider: 'gocardless', updatedAt: FieldValue.serverTimestamp() })
console.log(`\nMarked ${stamp.length} members as paying by Direct Debit.`)
