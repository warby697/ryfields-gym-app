// Health check across every live member. Reports what is wrong and with whom,
// and (with `apply`) marks the clean ones as checked so the review queue only
// holds people who genuinely need a human.
//
//   node scripts/audit-members.mjs            (report only)
//   node scripts/audit-members.mjs apply      (also tick off the clean ones)
import { cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore(), auth = getAuth(), apply = process.argv.includes('apply')

const LIVE = ['active', 'payment_failed', 'pending_payment']
const money = m => (m == null ? '-' : `£${(m / 100).toFixed(2).replace(/\.00$/, '')}`)
const age = dob => (dob ? Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000) : null)
const REAL_PAYMENT = new Set(['paid_out', 'confirmed', 'submitted', 'created'])

const [members, types, payments, mandates, subs, orders] = await Promise.all([
  db.collection('members').get(), db.collection('membershipTypes').get(),
  db.collection('payments').get(), db.collection('mandates').get(),
  db.collection('subscriptions').get(), db.collection('shopOrders').get(),
])

const plan = Object.fromEntries(types.docs.map(d => [d.id, {
  name: String(d.get('name') || d.id), price: Number(d.get('priceMinor') || 0),
  interval: String(d.get('billingInterval') || 'monthly'),
}]))

const paysBy = new Map(), mandateBy = new Set(), subBy = new Set(), spentBy = new Set()
for (const d of payments.docs) {
  const id = String(d.get('memberId') || '')
  if (!id) continue
  spentBy.add(id)
  if (String(d.get('provider')) === 'gocardless' && REAL_PAYMENT.has(String(d.get('status')))) {
    if (!paysBy.has(id)) paysBy.set(id, [])
    paysBy.get(id).push(Number(d.get('amountMinor') || 0))
  }
}
for (const d of mandates.docs) if (!['cancelled', 'failed', 'expired'].includes(String(d.get('status')))) mandateBy.add(String(d.get('memberId') || ''))
for (const d of subs.docs) if (!['cancelled', 'finished'].includes(String(d.get('status')))) subBy.add(String(d.get('memberId') || ''))
for (const d of orders.docs) if (String(d.get('status')) === 'paid') spentBy.add(String(d.get('memberId') || ''))

const byEmail = new Map()
for (const m of members.docs) {
  const e = String(m.get('email') || '').toLowerCase()
  if (!e) continue
  if (!byEmail.has(e)) byEmail.set(e, [])
  byEmail.get(e).push(m)
}

const live = members.docs.filter(m => LIVE.includes(String(m.get('membershipStatus') || '')))
const issues = new Map()          // real problems, block a tick-off
const notes = new Map()           // worth knowing, but not a fault with the member
const add = (m, reason) => { if (!issues.has(m.id)) issues.set(m.id, []); issues.get(m.id).push(reason) }
const note = (m, reason) => { if (!notes.has(m.id)) notes.set(m.id, []); notes.get(m.id).push(reason) }

for (const m of live) {
  const first = String(m.get('firstName') || '').trim(), last = String(m.get('lastName') || '').trim()
  const email = String(m.get('email') || '').trim(), typeId = String(m.get('membershipTypeId') || '')
  const status = String(m.get('membershipStatus') || ''), own = m.get('priceMinor')
  const type = plan[typeId]

  if (!first || !last) add(m, 'name is incomplete')
  else if (first.toLowerCase() === last.toLowerCase()) add(m, 'first and last name are the same')
  else if (/\b(teen|test|tbc|unknown)\b/i.test(`${first} ${last}`)) add(m, `placeholder name "${first} ${last}"`)

  if (!email) add(m, 'no email address')
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) add(m, `email looks wrong: ${email}`)
  if (!String(m.get('phone') || '').trim()) note(m, 'no phone number')

  if (!typeId) add(m, 'no membership type set')
  else if (!type) add(m, `membership type "${typeId}" does not exist`)

  // Money: what we say they pay, against what they actually pay.
  const displayed = typeof own === 'number' ? own : type?.price
  const amounts = [...new Set(paysBy.get(m.id) || [])]
  if (type && displayed == null) add(m, 'no price on record')
  if (amounts.length === 1 && displayed != null && amounts[0] !== displayed && type?.interval !== 'annual') {
    const household = (byEmail.get(email.toLowerCase()) || []).filter(o => o.id !== m.id)
    const explained = household.some(o => {
      const theirs = typeof o.get('priceMinor') === 'number' ? o.get('priceMinor') : plan[String(o.get('membershipTypeId') || '')]?.price
      return theirs === amounts[0]
    })
    if (!explained) add(m, `we say ${money(displayed)} but they pay ${money(amounts[0])}`)
  }

  // How are they actually paying us?
  const hasRoute = mandateBy.has(m.id) || subBy.has(m.id) || m.get('cashSchedule') || (paysBy.get(m.id) || []).length > 0
  if (status === 'active' && !hasRoute) note(m, 'no record of how they pay us')
  if (status === 'pending_payment') add(m, 'joined but payment never set up')

  // Teen rules.
  if (typeId === 'teen') {
    const years = age(m.get('dob'))
    if (years == null) add(m, 'teen membership with no date of birth')
    else if (years < 13 || years > 17) add(m, `on the teen rate but ${years} years old`)
    if (!m.get('linkedAdultMemberId')) add(m, 'teen with no responsible adult linked')
  }

  // Duplicates: same person twice. A retired record is the fix, not the fault,
  // so only count a twin that is still live.
  const twins = live.filter(o => o.id !== m.id &&
    String(o.get('firstName') || '').toLowerCase() === first.toLowerCase() &&
    String(o.get('lastName') || '').toLowerCase() === last.toLowerCase())
  if (twins.length) add(m, `possible duplicate of ${twins.map(t => t.get('memberNumber')).join(', ')}`)
}

// Does their login match the address we hold?
for (const m of live.filter(x => x.get('authUid'))) {
  try {
    const u = await auth.getUser(String(m.get('authUid')))
    if (String(u.email || '').toLowerCase() !== String(m.get('email') || '').toLowerCase())
      add(m, `signs in as ${u.email}, we hold ${m.get('email')}`)
  } catch { add(m, 'linked to a login that no longer exists') }
}

const clean = live.filter(m => !issues.has(m.id))
console.log(`Live members: ${live.length}`)
console.log(`  clean            : ${clean.length}`)
console.log(`  need a look      : ${issues.size}\n`)

const grouped = new Map()
for (const [id, reasons] of issues) for (const r of reasons) {
  const key = r.replace(/".*?"/, '"..."').replace(/£[\d.]+/g, '£x').replace(/\d+ years old/, 'N years old')
    .replace(/of RYF-[\d, RYF-]+/, 'of another record').replace(/signs in as .*/, 'login email differs from the one we hold')
    .replace(/email looks wrong: .*/, 'email looks wrong')
  if (!grouped.has(key)) grouped.set(key, [])
  grouped.get(key).push(id)
}
for (const [reason, ids] of [...grouped.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${String(ids.length).padStart(3)}  ${reason}`)
  for (const id of ids.slice(0, 4)) {
    const m = members.docs.find(d => d.id === id)
    console.log(`       ${m.get('memberNumber')} ${m.get('firstName')} ${m.get('lastName')}`)
  }
  if (ids.length > 4) console.log(`       ...and ${ids.length - 4} more`)
}

if (!apply) { console.log('\nReport only. Add `apply` to tick off the clean ones.'); process.exit(0) }
let ticked = 0
for (const m of clean) {
  if (m.get('staffChecked') === true && m.get('needsReview') !== true) continue
  await db.collection('members').doc(m.id).update({
    staffChecked: true, staffCheckedAt: FieldValue.serverTimestamp(), staffCheckedBy: 'audit',
    needsReview: false, reviewReason: null, updatedAt: FieldValue.serverTimestamp() })
  ticked++
}
console.log(`\nTicked off ${ticked} clean members. The review list now holds only the ones above.`)
