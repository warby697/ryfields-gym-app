// The Thursday evening shuffle, October 2026.
//
//   Step at 6pm is binned, from this week.
//   LBT moves from 7pm to 6pm, from this week.
//   Dance and Tone starts at 7pm in the Village Hall from Thursday 22 October.
//
// Templates decide what gets built from here on, but the next three weeks of
// sessions already exist, so those have to be moved or cancelled by hand. Anyone
// booked on a session that moves is told, by the usual class changed email.
//
//   node scripts/thursday-timetable-change.mjs        (report)
//   node scripts/thursday-timetable-change.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const show = value => value?.toDate
  ? value.toDate().toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '-'
const future = docs => docs.filter(d => (d.get('startsAt')?.toMillis?.() || 0) > Date.now())
  .sort((a, b) => a.get('startsAt').toMillis() - b.get('startsAt').toMillis())

const [stepSessions, lbtSessions] = await Promise.all([
  db.collection('classSessions').where('templateId', '==', 'step').get(),
  db.collection('classSessions').where('templateId', '==', 'lbt').get(),
])
const stepToGo = future(stepSessions.docs), lbtToMove = future(lbtSessions.docs)

console.log('STEP, to be cancelled:')
for (const s of stepToGo) console.log(`   ${show(s.get('startsAt'))}  booked ${s.get('bookedCount') || 0}`)
console.log('\nLBT, moving from 7pm to 6pm:')
let toTell = 0
for (const s of lbtToMove) {
  const bookings = await s.ref.collection('bookings').where('status', 'in', ['confirmed', 'waitlisted']).get()
  toTell += bookings.size
  console.log(`   ${show(s.get('startsAt'))} -> 18:00   ${bookings.size ? `${bookings.size} to tell: ${bookings.docs.map(b => b.get('memberName') || b.get('memberId')).join(', ')}` : 'nobody booked'}`)
}
console.log(`\n${toTell} member booking${toTell === 1 ? '' : 's'} will get a "this class has moved" email.`)
console.log('Dance and Tone: switched on, first one Thursday 22 October, 7pm, Village Hall.')

if (!apply) { console.log('\nReport only. Add `apply` to make the changes.'); process.exit(0) }

// Step: no more sessions built, and the ones already in the diary cancelled.
await db.collection('classTemplates').doc('step').update({
  active: false, endsAfter: '2026-10-14', updatedAt: FieldValue.serverTimestamp(),
})
for (const session of stepToGo) {
  await session.ref.update({
    status: 'cancelled', cancelledAt: FieldValue.serverTimestamp(),
    cancelReason: 'Step has finished. Thursday evenings are now LBT at 6pm and Dance and Tone at 7pm.',
    bookedCount: 0, waitlistCount: 0, updatedAt: FieldValue.serverTimestamp(),
  })
}

// LBT: an hour earlier, from now on and for the ones already in the diary.
await db.collection('classTemplates').doc('lbt').update({ startTime: '18:00', updatedAt: FieldValue.serverTimestamp() })
for (const session of lbtToMove) {
  const was = session.get('startsAt').toDate()
  const moved = new Date(was.getTime() - 60 * 60_000)
  const startsAt = Timestamp.fromDate(moved)
  await session.ref.update({
    startsAt,
    endsAt: Timestamp.fromMillis(moved.getTime() + 60 * 60_000),
    bookingClosesAt: startsAt,
    cancellationCutoffAt: Timestamp.fromMillis(moved.getTime() - 120 * 60_000),
    // This pair is what sends everyone booked an email.
    memberChangeAt: FieldValue.serverTimestamp(),
    memberChangeSummary: 'LBT has moved an hour earlier and now starts at 6pm, same place, same class. Dance and Tone takes the 7pm slot over at the Village Hall if you fancy both.',
    updatedAt: FieldValue.serverTimestamp(),
  })
}

// And the new one, now the 7pm slot is free.
await db.collection('classTemplates').doc('dance-and-tone').update({ active: true, updatedAt: FieldValue.serverTimestamp() })

console.log('\nDone. Step cancelled, LBT moved to 6pm, Dance and Tone switched on.')
