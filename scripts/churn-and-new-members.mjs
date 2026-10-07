// Who has left recently, why, and what we had sent them first. Plus how the newest
// members are getting on. Read only.
//
//   node scripts/churn-and-new-members.mjs [days]
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const days = Number(process.argv[2] || 45)
const since = Date.now() - days * 86400000
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const day = ms => new Date(ms).toISOString().slice(0, 10)
const ms = v => v?.toMillis?.() ?? (v instanceof Date ? v.getTime() : 0)

const members = await db.collection('members').get()
const byId = new Map(members.docs.map(d => [d.id, d]))
const name = d => `${d.get('firstName') || ''} ${d.get('lastName') || ''}`.trim()

// Every cancellation and suspension in the window, from the members' own history.
const leavers = []
await Promise.all(members.docs.map(async person => {
  const history = await person.ref.collection('statusHistory').get()
  for (const h of history.docs) {
    const at = ms(h.get('effectiveAt'))
    if (at < since) continue
    if (!['cancelled', 'suspended'].includes(String(h.get('to')))) continue
    leavers.push({ person, at, to: String(h.get('to')), from: String(h.get('from') || ''), source: String(h.get('source') || ''), reason: String(h.get('reason') || '') })
  }
}))
leavers.sort((a, b) => a.at - b.at)

// Everything we emailed in the window, so a spike can be lined up against the dates.
const outbox = await db.collection('emailOutbox').get()
const sent = outbox.docs.filter(e => ms(e.get('sentAt')) >= since)
const emailsTo = new Map()
for (const e of sent) {
  const to = String(e.get('to') || '').toLowerCase()
  if (!emailsTo.has(to)) emailsTo.set(to, [])
  emailsTo.get(to).push({ kind: String(e.get('kind')), at: ms(e.get('sentAt')) })
}

console.log(`LAST ${days} DAYS: ${leavers.filter(l => l.to === 'cancelled').length} cancelled, ${leavers.filter(l => l.to === 'suspended').length} paused\n`)
for (const l of leavers) {
  const joined = ms(l.person.get('createdAt'))
  const was = joined ? Math.round((l.at - joined) / 86400000) : null
  const email = String(l.person.get('email') || '').toLowerCase()
  const before = (emailsTo.get(email) || []).filter(e => e.at <= l.at && e.at > l.at - 14 * 86400000)
  console.log(`${day(l.at)}  ${l.to.toUpperCase().padEnd(9)} ${name(l.person).padEnd(22)} member ${was === null ? '?' : was + 'd'}`)
  console.log(`            by ${l.source || 'unknown'}: ${l.reason || 'no reason recorded'}`)
  console.log(`            emails in the 14 days before: ${before.length ? before.map(e => `${e.kind} (${day(e.at)})`).join(', ') : 'none'}`)
}

console.log('\nWHAT WE SENT, BY DAY')
const byDay = new Map()
for (const e of sent) {
  const key = `${day(ms(e.get('sentAt')))}  ${String(e.get('kind'))}`
  byDay.set(key, (byDay.get(key) || 0) + 1)
}
for (const key of [...byDay.keys()].sort()) console.log(`   ${key.padEnd(44)} ${byDay.get(key)}`)

// The newest members: are they actually coming in?
const visits = await db.collection('visits').get()
const visitsBy = new Map()
for (const v of visits.docs) {
  const id = String(v.get('memberId') || '')
  const at = ms(v.get('checkedInAt'))
  if (!id || !at) continue
  if (!visitsBy.has(id)) visitsBy.set(id, [])
  visitsBy.get(id).push(at)
}
const LIVE = ['active', 'payment_failed', 'pending_payment']
const newish = members.docs.filter(d => ms(d.get('createdAt')) >= Date.now() - 56 * 86400000)
console.log(`\nJOINED IN THE LAST 8 WEEKS: ${newish.length}`)
let never = 0, onceOnly = 0, stopped = 0, going = 0
for (const person of newish) {
  const mine = (visitsBy.get(person.id) || []).sort((a, b) => a - b)
  const last = mine[mine.length - 1] || 0
  if (!mine.length) never++
  else if (mine.length === 1) onceOnly++
  else if (last < Date.now() - 21 * 86400000) stopped++
  else going++
}
console.log(`   never been in                 ${never}`)
console.log(`   came once and not since       ${onceOnly}`)
console.log(`   came a few times, then stopped (3+ weeks quiet) ${stopped}`)
console.log(`   still coming in               ${going}`)

console.log('\nNEWEST MEMBERS ONE BY ONE')
for (const person of newish.sort((a, b) => ms(b.get('createdAt')) - ms(a.get('createdAt')))) {
  const mine = (visitsBy.get(person.id) || []).sort((a, b) => a - b)
  const email = String(person.get('email') || '').toLowerCase()
  const got = (emailsTo.get(email) || []).map(e => e.kind)
  console.log(`   ${day(ms(person.get('createdAt')))}  ${name(person).padEnd(22)} ${String(person.get('membershipStatus')).padEnd(16)} visits ${String(mine.length).padEnd(3)} last ${mine.length ? day(mine[mine.length - 1]) : '-'}  emails: ${got.length ? [...new Set(got)].join(', ') : 'none'}`)
}

// Anyone live who has gone quiet, new or not: the people worth a word.
console.log('\nQUIET BUT STILL PAYING (no visit in 4 weeks)')
const quiet = members.docs.filter(d => {
  if (!LIVE.includes(String(d.get('membershipStatus')))) return false
  const mine = visitsBy.get(d.id) || []
  const last = Math.max(0, ...mine)
  return last && last < Date.now() - 28 * 86400000
})
console.log(`   ${quiet.length} members`)
for (const person of quiet.slice(0, 25)) {
  const mine = visitsBy.get(person.id) || []
  console.log(`   ${name(person).padEnd(22)} last in ${day(Math.max(...mine))}  ${mine.length} visits all told`)
}
