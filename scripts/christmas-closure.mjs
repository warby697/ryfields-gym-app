// Christmas 2026: no classes from Fri 18 Dec to Sun 3 Jan inclusive.
// Cancels every class in that window the same way the app's Cancel button does
// (bookings cancelled, member class credits given back, drop-ins emailed and Paul
// told to refund by the email scan), and pre-creates the not-yet-made sessions as
// cancelled so the nightly generator never puts them back.
//
//   node scripts/christmas-closure.mjs         (report only)
//   node scripts/christmas-closure.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
const FIRST = '2026-12-18', LAST = '2027-01-03', REASON = 'Closed for Christmas'
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const london = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
const show = ms => new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const from = Date.parse(FIRST + 'T00:00:00Z') - 3600e3, to = Date.parse(LAST + 'T23:59:59Z') + 3600e3
const snap = await db.collection('classSessions').where('startsAt', '>=', Timestamp.fromMillis(from)).where('startsAt', '<=', Timestamp.fromMillis(to)).get()
const inWindow = snap.docs.filter(d => { const k = london(d.get('startsAt').toMillis()); return k >= FIRST && k <= LAST })
let people = 0
for (const s of inWindow) {
  const b = (await s.ref.collection('bookings').get()).docs.filter(x => ['confirmed', 'waitlisted'].includes(String(x.get('status'))))
  people += b.length
  console.log(`${show(s.get('startsAt').toMillis())}  ${s.get('nameSnapshot')}  [${s.get('status')}]  booked: ${b.map(x => `${x.get('memberName') || x.id}${x.get('dropIn') || String(x.id).startsWith('dropin_') ? ' (paid drop-in)' : ''}`).join(', ') || 'none'}`)
}
// Sessions the generator has not made yet
const templates = await db.collection('classTemplates').where('active', '==', true).get()
const missing = []
for (let t = Date.parse(FIRST + 'T12:00:00Z'); t <= Date.parse(LAST + 'T12:00:00Z'); t += 86400e3) {
  const d = new Date(t), key = d.toISOString().slice(0, 10)
  for (const tp of templates.docs) if (tp.get('dayOfWeek') === d.getUTCDay() && !inWindow.some(s => s.id === `${tp.id}_${key}`)) missing.push({ id: `${tp.id}_${key}`, tp, key })
}
console.log(`\n${inWindow.length} classes in the diary, ${people} people booked; ${missing.length} not made yet: ${missing.map(m => m.id).join(', ')}`)
if (!apply) process.exit(0)

for (const s of inWindow) {
  if (s.get('status') === 'cancelled') continue
  await db.runTransaction(async tx => {
    const session = await tx.get(s.ref), bookings = await tx.get(s.ref.collection('bookings'))
    if (session.get('status') === 'cancelled') return
    const active = bookings.docs.filter(i => ['confirmed', 'waitlisted'].includes(String(i.get('status'))))
    const credit = active.filter(i => i.get('usedCredit') === true), refs = credit.map(i => db.collection('members').doc(String(i.get('memberId') || i.id)))
    const members = refs.length ? await tx.getAll(...refs) : []
    tx.update(s.ref, { status: 'cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelledByUid: 'christmas-closure-script', cancelReason: REASON, bookedCount: 0, waitlistCount: 0, updatedAt: FieldValue.serverTimestamp() })
    for (const i of active) tx.update(i.ref, { status: 'cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelReason: REASON, cancelledByStaff: true, creditForfeited: false })
    for (const m of members) if (m.exists) tx.update(m.ref, { classCredits: Math.min(50, Number(m.get('classCredits') || 0) + 1), updatedAt: FieldValue.serverTimestamp() })
  })
}
for (const m of missing) {
  await db.collection('classSessions').doc(m.id).create({ templateId: m.tp.id, nameSnapshot: m.tp.get('name'), status: 'cancelled', cancelReason: REASON, cancelledByUid: 'christmas-closure-script', startsAt: Timestamp.fromMillis(Date.parse(m.key + 'T12:00:00Z')), bookedCount: 0, waitlistCount: 0, capacity: 0, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }).catch(e => console.log('skip', m.id, e.message))
}
console.log('done')
