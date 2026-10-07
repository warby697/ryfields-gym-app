// Did the cancellations follow our emails, or not? Lines the two bulk sends up
// against who actually left. Read only.
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const ms = v => v?.toMillis?.() ?? 0
const day = t => new Date(t).toISOString().slice(0, 10)

const [members, outbox] = await Promise.all([db.collection('members').get(), db.collection('emailOutbox').get()])
const name = d => `${d.get('firstName') || ''} ${d.get('lastName') || ''}`.trim()

// The bulk sends: anything where the same subject went to a crowd.
const bulk = new Map()
for (const e of outbox.docs) {
  if (String(e.get('kind')) !== 'urgent_notice') continue
  const subject = String(e.get('variables')?.subject || '(no subject)')
  const to = String(e.get('to') || '').toLowerCase()
  if (!bulk.has(subject)) bulk.set(subject, { to: new Set(), first: Infinity, status: new Map() })
  const row = bulk.get(subject)
  row.to.add(to)
  const at = ms(e.get('sentAt')) || ms(e.get('createdAt'))
  if (at && at < row.first) row.first = at
  row.status.set(String(e.get('status')), (row.status.get(String(e.get('status'))) || 0) + 1)
}

// Who has cancelled, and what did it
const cancels = []
await Promise.all(members.docs.map(async person => {
  const history = await person.ref.collection('statusHistory').get()
  const last = history.docs.map(h => ({ at: ms(h.get('effectiveAt')), to: String(h.get('to')), source: String(h.get('source') || ''), reason: String(h.get('reason') || '') }))
    .filter(h => h.to === 'cancelled').sort((a, b) => b.at - a.at)[0]
  if (last && last.at >= Date.now() - 60 * 86400000) cancels.push({ person, ...last })
}))

console.log('BULK SENDS')
for (const [subject, row] of [...bulk.entries()].sort((a, b) => a[1].first - b[1].first)) {
  if (row.to.size < 5) continue
  const leftAfter = cancels.filter(c => row.to.has(String(c.person.get('email') || '').toLowerCase()) && c.at >= row.first)
  console.log(`\n   ${day(row.first)}  "${subject}"`)
  console.log(`      sent to ${row.to.size} people (${[...row.status].map(([s, n]) => `${n} ${s}`).join(', ')})`)
  console.log(`      of those, ${leftAfter.length} have cancelled since`)
  for (const c of leftAfter) console.log(`         ${day(c.at)} ${name(c.person)} - ${c.reason}`)
}

console.log('\nWHY THE CANCELLATIONS HAPPENED (last 60 days)')
const byCause = new Map()
for (const c of cancels) {
  const cause = c.source === 'gocardless_webhook' ? 'Member cancelled the Direct Debit at their bank'
    : c.source === 'staff' ? 'We cancelled it in the staff area'
    : c.source === 'stripe_webhook' ? 'Card subscription ended'
    : `Admin tidy-up (${c.source || 'unknown'})`
  byCause.set(cause, (byCause.get(cause) || 0) + 1)
}
for (const [cause, n] of [...byCause].sort((a, b) => b[1] - a[1])) console.log(`   ${String(n).padStart(3)}  ${cause}`)

const everEmailed = new Set()
for (const e of outbox.docs) if (String(e.get('kind')) === 'urgent_notice') everEmailed.add(String(e.get('to') || '').toLowerCase())
const leaversEmailed = cancels.filter(c => everEmailed.has(String(c.person.get('email') || '').toLowerCase()))
console.log(`\n   ${leaversEmailed.length} of the ${cancels.length} who cancelled had ever had one of our round-robin emails.`)

// How many of the leavers had ever actually used the place
const visits = await db.collection('visits').get()
const counts = new Map()
for (const v of visits.docs) {
  const id = String(v.get('memberId') || '')
  if (id) counts.set(id, (counts.get(id) || 0) + 1)
}
const neverCame = cancels.filter(c => !counts.get(c.person.id))
console.log(`   ${neverCame.length} of the ${cancels.length} never set foot in the gym at all.`)
const oneOrTwo = cancels.filter(c => [1, 2].includes(counts.get(c.person.id) || 0))
console.log(`   ${oneOrTwo.length} came only once or twice.`)
console.log(`   ${cancels.length - neverCame.length - oneOrTwo.length} were using it properly and still left.`)
for (const c of cancels.filter(c => (counts.get(c.person.id) || 0) > 2))
  console.log(`      ${name(c.person)} - ${counts.get(c.person.id)} visits, cancelled ${day(c.at)}`)
