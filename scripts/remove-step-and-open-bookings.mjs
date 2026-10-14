// Two jobs, October 2026.
//
//   Step has finished, so take it off the timetable altogether rather than
//   leaving a row of cancelled classes on there.
//   Booking opens four weeks ahead instead of two, on every class.
//
// Everything about Step is written to a backup file first, because a deleted
// class and its history cannot be got back.
//
//   node scripts/remove-step-and-open-bookings.mjs        (report)
//   node scripts/remove-step-and-open-bookings.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { readFileSync, writeFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
const WEEKS_AHEAD = 28
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const show = v => v?.toDate ? v.toDate().toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-'

const stepSessions = await db.collection('classSessions').where('templateId', '==', 'step').get()
let bookingsOnStep = 0
for (const session of stepSessions.docs) bookingsOnStep += (await session.ref.collection('bookings').get()).size

console.log(`STEP: ${stepSessions.size} sessions on file, ${bookingsOnStep} bookings between them`)
const past = stepSessions.docs.filter(d => (d.get('startsAt')?.toMillis?.() || 0) <= Date.now()).length
console.log(`   ${past} already happened, ${stepSessions.size - past} still in the diary`)

const templates = await db.collection('classTemplates').get()
const live = templates.docs.filter(t => t.id !== 'step' && t.get('active') !== false)
console.log(`\nBOOKING WINDOW: ${live.length} classes to open four weeks ahead`)
for (const t of live) console.log(`   ${String(t.get('name')).padEnd(28)} opens ${t.get('bookingOpenDays')} days before -> ${WEEKS_AHEAD}`)

const future = await db.collection('classSessions').where('startsAt', '>=', Timestamp.now()).get()
const toOpen = future.docs.filter(d => d.get('templateId') !== 'step' && d.get('status') !== 'cancelled')
console.log(`\n${toOpen.length} classes already in the diary will have booking opened now`)

if (!apply) { console.log('\nReport only. Add `apply` to do it.'); process.exit(0) }

// Keep a copy of Step before it goes.
const backup = { removedOn: new Date().toISOString(), template: null, sessions: [] }
const stepTemplate = await db.collection('classTemplates').doc('step').get()
if (stepTemplate.exists) backup.template = stepTemplate.data()
for (const session of stepSessions.docs) {
  const bookings = await session.ref.collection('bookings').get()
  backup.sessions.push({ id: session.id, data: session.data(), bookings: bookings.docs.map(b => ({ id: b.id, data: b.data() })) })
}
const file = `scripts/removed-step-${new Date().toISOString().slice(0, 10)}.json`
writeFileSync(file, JSON.stringify(backup, null, 2))
console.log(`\nBacked up to ${file}`)

for (const session of stepSessions.docs) {
  const bookings = await session.ref.collection('bookings').get()
  for (const booking of bookings.docs) await booking.ref.delete()
  await session.ref.delete()
}
if (stepTemplate.exists) await stepTemplate.ref.delete()
console.log(`Step removed: ${stepSessions.size} sessions and the class itself.`)

for (const template of live) await template.ref.update({ bookingOpenDays: WEEKS_AHEAD, updatedAt: FieldValue.serverTimestamp() })
for (const session of toOpen) {
  const starts = session.get('startsAt').toMillis()
  await session.ref.update({ bookingOpensAt: Timestamp.fromMillis(starts - WEEKS_AHEAD * 86_400_000), updatedAt: FieldValue.serverTimestamp() })
}
console.log(`Booking now opens four weeks ahead on ${live.length} classes, and on the ${toOpen.length} already in the diary.`)
