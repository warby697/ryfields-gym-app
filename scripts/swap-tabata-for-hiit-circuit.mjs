// Tuesday evenings change from 20 October 2026.
//
//   Tabata at 6pm finishes. Tomorrow's runs as normal, then it comes off.
//   HIIT Circuit takes the slot at 6.15pm, taught by Paul.
//
// Sessions that have already happened are kept. Deleting those would wipe the
// attendance history of everyone who came, which is not what "remove the class"
// means. Only what is still in the diary from the 20th goes.
//
//   node scripts/swap-tabata-for-hiit-circuit.mjs        (report)
//   node scripts/swap-tabata-for-hiit-circuit.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync, writeFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
const CHANGEOVER = '2026-10-20'
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const show = v => v?.toDate ? v.toDate().toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-'
const dayKey = v => v.toDate().toISOString().slice(0, 10)

const description = [
  'Forty five minutes, a room full of stations, and a clock that does not care how you feel about it. HIIT Circuit is the fastest, loudest, most satisfying class on the timetable.',
  'You work hard in short bursts, you move, you recover, you go again. Cardio, strength, bodyweight, the lot. Every round is a different station so nothing drags and nothing gets boring, and the whole thing is over before you have had chance to talk yourself out of it.',
  'Paul runs it and counts you through every interval, so you are never left wondering what comes next. Go flat out or take it steady, the work is yours to set and every station can be made easier or harder on the spot.',
  'It suits everybody. First timers get through it, regulars get a kicking, and both leave feeling like they have actually done something. You will be sweating within five minutes and grinning by the end.',
  'All the kit is here. Bring water, bring a towel, and get there a few minutes early so you can grab a station.',
].join('\n\n')

const tabata = await db.collection('classTemplates').doc('indoor-bootcamp').get()
const sessions = await db.collection('classSessions').where('templateId', '==', 'indoor-bootcamp').get()
const going = sessions.docs.filter(d => dayKey(d.get('startsAt')) >= CHANGEOVER)
const staying = sessions.docs.filter(d => dayKey(d.get('startsAt')) < CHANGEOVER)

console.log(`TABATA ON TUESDAYS: ${sessions.size} sessions on file`)
console.log(`   ${staying.length} kept, including tomorrow's, which runs as normal`)
console.log(`   ${going.length} removed, from ${CHANGEOVER} onwards:`)
let affected = []
for (const session of going) {
  const bookings = await session.ref.collection('bookings').where('status', 'in', ['confirmed', 'waitlisted']).get()
  console.log(`      ${show(session.get('startsAt'))}  ${bookings.size} booked`)
  for (const b of bookings.docs) affected.push({ name: b.get('memberName'), memberId: String(b.get('memberId') || b.id), when: show(session.get('startsAt')) })
}
console.log(`\nHIIT CIRCUIT: Tuesdays 18:15, 45 minutes, Ryfields Gym, Paul, from ${CHANGEOVER}`)
console.log(`\n${affected.length} booking${affected.length === 1 ? '' : 's'} on a Tabata that is being removed:`)
for (const one of affected) console.log(`   ${one.name} on ${one.when}`)
console.log('No emails are sent by this script. Those members need a word.')

if (!apply) { console.log('\nReport only. Add `apply` to do it.'); process.exit(0) }

const backup = {
  removedOn: new Date().toISOString(), changeover: CHANGEOVER,
  template: tabata.exists ? tabata.data() : null,
  sessions: [],
}
for (const session of going) {
  const bookings = await session.ref.collection('bookings').get()
  backup.sessions.push({ id: session.id, data: session.data(), bookings: bookings.docs.map(b => ({ id: b.id, data: b.data() })) })
}
const file = `scripts/removed-tuesday-tabata-${new Date().toISOString().slice(0, 10)}.json`
writeFileSync(file, JSON.stringify(backup, null, 2))
console.log(`\nBacked up to ${file}`)

for (const session of going) {
  const bookings = await session.ref.collection('bookings').get()
  for (const booking of bookings.docs) await booking.ref.delete()
  await session.ref.delete()
}
// The class itself stops here. The Saturday morning Tabata is a different
// template and is not touched.
if (tabata.exists) await tabata.ref.delete()
console.log(`Tuesday Tabata removed: ${going.length} sessions and the class. ${staying.length} past sessions kept.`)

await db.collection('classTemplates').doc('hiit-circuit').set({
  name: 'HIIT Circuit', description,
  dayOfWeek: 2, startTime: '18:15', durationMinutes: 45,
  location: 'Ryfields Gym', instructorNames: ['Paul'],
  defaultCapacity: 20, bookingOpenDays: 28, cancellationCutoffMinutes: 120,
  startsFrom: CHANGEOVER, active: true,
  createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
})
console.log('HIIT Circuit added, first one Tuesday 20 October at 6.15pm.')
