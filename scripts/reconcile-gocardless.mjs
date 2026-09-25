// Reconciles live GoCardless subscriptions against the member records.
// Read-only on both sides. Answers three questions that cost real money:
//   1. Who is paying us but has no member record, or a wrong one?
//   2. Who is still paying while we think they have left?
//   3. Where does the amount we collect differ from the price we show?
//
//   GOCARDLESS_ACCESS_TOKEN=... GOOGLE_APPLICATION_CREDENTIALS=... node scripts/reconcile-gocardless.mjs
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim()
if (!token) { console.error('Set GOCARDLESS_ACCESS_TOKEN first.'); process.exit(1) }
const base = token.startsWith('sandbox_') ? 'https://api-sandbox.gocardless.com' : 'https://api.gocardless.com'

const gc = async path => {
  const res = await fetch(base + path, { headers: {
    Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  return res.json()
}
// Page through a collection in bulk rather than asking per customer.
const all = async (name) => {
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

const [customers, mandates, subscriptions] = await Promise.all([all('customers'), all('mandates'), all('subscriptions')])
console.log(`GoCardless: ${customers.length} customers, ${mandates.length} mandates, ${subscriptions.length} subscriptions`)

const customerById = new Map(customers.map(c => [c.id, c]))
const mandateById = new Map(mandates.map(m => [m.id, m]))
const live = subscriptions.filter(s => ['active', 'pending_customer_approval'].includes(String(s.status)))
console.log(`  live subscriptions: ${live.length}\n`)

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const members = (await db.collection('members').get()).docs
const types = Object.fromEntries((await db.collection('membershipTypes').get()).docs.map(d =>
  [d.id, { price: Number(d.get('priceMinor') || 0), interval: String(d.get('billingInterval') || 'monthly') }]))

const byCustomerId = new Map(), byEmail = new Map(), byName = new Map()
for (const m of members) {
  const cid = String(m.get('gocardlessCustomerId') || ''); if (cid) byCustomerId.set(cid, m)
  const email = String(m.get('email') || '').toLowerCase()
  if (email) { if (!byEmail.has(email)) byEmail.set(email, []); byEmail.get(email).push(m) }
  const name = `${m.get('firstName') || ''} ${m.get('lastName') || ''}`.trim().toLowerCase()
  if (name) { if (!byName.has(name)) byName.set(name, []); byName.get(name).push(m) }
}
const LIVE_STATUS = ['active', 'payment_failed', 'pending_payment']
const money = p => `£${(Number(p || 0) / 100).toFixed(2)}`
const priceOf = m => {
  const own = m.get('priceMinor')
  if (typeof own === 'number') return own
  return types[String(m.get('membershipTypeId') || '')]?.price
}

const noRecord = [], notLive = [], mismatched = []
const seen = new Set()

for (const sub of live) {
  const mandate = mandateById.get(sub.links?.mandate)
  const customer = mandate ? customerById.get(mandate.links?.customer) : null
  if (!customer) continue
  const email = String(customer.email || '').toLowerCase()
  const name = `${customer.given_name || ''} ${customer.family_name || ''}`.trim()
  const label = `${name} <${email}>  ${money(sub.amount)}/${sub.interval_unit}  "${String(sub.name || '').trim()}"`

  // Match on the customer id first, then the address, then the name.
  let match = byCustomerId.get(customer.id)
  if (!match) {
    const sameEmail = (byEmail.get(email) || [])
    // A household shares one address, so prefer whoever is on the matching price.
    match = sameEmail.find(m => priceOf(m) === Number(sub.amount) && !seen.has(m.id))
      || sameEmail.find(m => !seen.has(m.id))
  }
  if (!match) match = (byName.get(name.toLowerCase()) || []).find(m => !seen.has(m.id))

  if (!match) { noRecord.push(label); continue }
  seen.add(match.id)
  const status = String(match.get('membershipStatus') || '')
  const ref = `${match.get('memberNumber')} ${match.get('firstName')} ${match.get('lastName')}`
  if (!LIVE_STATUS.includes(status)) { notLive.push(`${label}\n        our record: ${ref} is "${status}"`); continue }
  const shown = priceOf(match)
  const monthly = types[String(match.get('membershipTypeId') || '')]?.interval === 'annual'
  if (!monthly && shown != null && Number(sub.amount) !== shown)
    mismatched.push(`${ref}: collecting ${money(sub.amount)}, app shows ${money(shown)}`)
}

const report = (title, rows) => {
  console.log(`${title} (${rows.length})`)
  for (const r of rows) console.log(`   ${r}`)
  console.log('')
}
report('PAYING US, BUT NO MATCHING MEMBER RECORD', noRecord)
report('STILL PAYING, BUT WE THINK THEY HAVE LEFT', notLive)
report('AMOUNT COLLECTED DOES NOT MATCH THE APP', mismatched)

const liveMembers = members.filter(m => LIVE_STATUS.includes(String(m.get('membershipStatus') || '')))
const unmatched = liveMembers.filter(m => !seen.has(m.id))
console.log(`Live members with no live GoCardless subscription: ${unmatched.length}`)
console.log('  (expected to be large: cash payers, annual members and imports without payment history)')
