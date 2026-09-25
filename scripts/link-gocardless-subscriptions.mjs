// Links each member to their own GoCardless subscription, so the app knows whose
// money is whose. Without it, suspending or cancelling a membership quietly does
// nothing to the payments, and nobody can tell which Direct Debit belongs to whom.
//
// Only links where it is certain. A household sharing one email address, or a
// subscription in somebody else's name, is listed for a human instead.
//
//   node scripts/link-gocardless-subscriptions.mjs          (report)
//   node scripts/link-gocardless-subscriptions.mjs apply    (write the links)
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim()
if (!token) { console.error('Set GOCARDLESS_ACCESS_TOKEN first.'); process.exit(1) }
const apply = process.argv.includes('apply')
const headers = { Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' }
const all = async name => {
  const out = []
  let after = ''
  for (let page = 0; page < 40; page++) {
    const res = await fetch(`https://api.gocardless.com/${name}?limit=500${after ? `&after=${after}` : ''}`, { headers })
    if (!res.ok) throw new Error(`${name} -> ${res.status}`)
    const data = await res.json()
    out.push(...data[name])
    after = data.meta?.cursors?.after
    if (!after) break
  }
  return out
}

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const [customers, mandates, subscriptions, memberDocs, typeDocs] = await Promise.all([
  all('customers'), all('mandates'), all('subscriptions'),
  db.collection('members').get(), db.collection('membershipTypes').get(),
])
const prices = Object.fromEntries(typeDocs.docs.map(d => [d.id, Number(d.get('priceMinor') || 0)]))
const priceOf = m => typeof m.get('priceMinor') === 'number' ? m.get('priceMinor') : prices[String(m.get('membershipTypeId') || '')] ?? null
const money = v => `£${(Number(v || 0) / 100).toFixed(2)}`
const norm = v => String(v || '').trim().toLowerCase()

const customerById = new Map(customers.map(c => [c.id, c]))
const mandateById = new Map(mandates.map(m => [m.id, m]))
const liveSubs = subscriptions.filter(s => s.status === 'active' || s.status === 'paused')
const ownerOf = sub => customerById.get(mandateById.get(sub.links?.mandate)?.links?.customer)

const LIVE = ['active', 'payment_failed', 'pending_payment', 'suspended']
const members = memberDocs.docs.filter(m => LIVE.includes(String(m.get('membershipStatus') || '')))

// A subscription already written on somebody's record belongs to them, full stop.
const claimed = new Map()
for (const m of memberDocs.docs) {
  const id = String(m.get('gocardlessSubscriptionId') || '')
  if (id) claimed.set(id, m)
}

const linked = [], ambiguous = [], nothingFound = [], alreadyFine = []
for (const member of members) {
  const name = `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim()
  const label = `${member.get('memberNumber')} ${name}`
  const existing = String(member.get('gocardlessSubscriptionId') || '')
  if (existing) {
    const sub = subscriptions.find(s => s.id === existing)
    if (sub && (sub.status === 'active' || sub.status === 'paused')) { alreadyFine.push(label); continue }
    // A dead link is worse than none: it hides a live Direct Debit somewhere else.
    ambiguous.push(`${label}: linked to ${existing}, which is "${sub ? sub.status : 'missing'}". Needs checking.`)
    continue
  }
  const email = norm(member.get('email'))
  const mine = liveSubs.filter(sub => {
    if (claimed.has(sub.id)) return false
    const owner = ownerOf(sub)
    if (!owner) return false
    return (email && norm(owner.email) === email) || norm(`${owner.given_name} ${owner.family_name}`) === norm(name)
  })
  if (!mine.length) { nothingFound.push(label); continue }

  let pick = mine
  // Their own name on the Direct Debit beats a shared household address.
  const byName = pick.filter(sub => norm(`${ownerOf(sub).given_name} ${ownerOf(sub).family_name}`) === norm(name))
  if (byName.length) pick = byName
  // Then the amount they are supposed to pay.
  if (pick.length > 1) {
    const price = priceOf(member)
    const byPrice = pick.filter(sub => Number(sub.amount) === price)
    if (byPrice.length === 1) pick = byPrice
  }
  if (pick.length !== 1) {
    ambiguous.push(`${label} (${money(priceOf(member))}): ${pick.length} possible Direct Debits: ` +
      pick.map(s => `${money(s.amount)} in the name of ${ownerOf(s).given_name} ${ownerOf(s).family_name}`).join(', '))
    continue
  }
  const sub = pick[0], owner = ownerOf(sub)
  claimed.set(sub.id, member)
  linked.push({ member, sub, owner, label, note: `${money(sub.amount)} ${sub.status}${norm(`${owner.given_name} ${owner.family_name}`) === norm(name) ? '' : ` (paid by ${owner.given_name} ${owner.family_name})`}` })
}

console.log(`Live members: ${members.length}`)
console.log(`  already linked and healthy : ${alreadyFine.length}`)
console.log(`  can be linked now          : ${linked.length}`)
console.log(`  need your eye              : ${ambiguous.length}`)
console.log(`  no Direct Debit found      : ${nothingFound.length} (cash, annual, L and Z, or none)\n`)
for (const row of linked) console.log(`   LINK  ${row.label} -> ${row.note}`)
if (ambiguous.length) { console.log('\nNeed your eye:'); for (const row of ambiguous) console.log(`   ${row}`) }

if (!apply) { console.log('\nReport only. Add `apply` to write the links.'); process.exit(0) }
for (const row of linked) {
  const mandate = mandateById.get(row.sub.links.mandate)
  await row.member.ref.update({
    gocardlessSubscriptionId: row.sub.id, gocardlessMandateId: mandate.id,
    gocardlessCustomerId: mandate.links.customer, paymentProvider: 'gocardless',
    updatedAt: FieldValue.serverTimestamp(),
  })
}
console.log(`\nLinked ${linked.length} members to their Direct Debit.`)
