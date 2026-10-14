// Puts back the Step sessions that had already happened, after they were deleted
// along with the ones still in the diary on 2026-10-12.
//
// Step itself stays off the timetable: only the twelve that already ran, and the
// ten bookings on them, come back, because that is attendance history and members'
// own records of classes they went to.
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const apply = process.argv.includes('apply')
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()

// Firestore timestamps come out of JSON as plain objects, so turn them back.
const revive = value => {
  if (value === null || typeof value !== 'object') return value
  if (typeof value._seconds === 'number' && typeof value._nanoseconds === 'number') return new Timestamp(value._seconds, value._nanoseconds)
  if (Array.isArray(value)) return value.map(revive)
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, revive(item)]))
}

const backup = JSON.parse(readFileSync('scripts/removed-step-2026-10-12.json', 'utf8'))
const past = backup.sessions.filter(s => s.data.startsAt._seconds * 1000 <= Date.now())
const show = s => new Date(s.data.startsAt._seconds * 1000).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

console.log(`Putting back ${past.length} Step sessions that had already run, with ${past.reduce((n, s) => n + s.bookings.length, 0)} bookings.`)
for (const s of past) console.log(`   ${show(s)}  ${s.bookings.length} booking${s.bookings.length === 1 ? '' : 's'}`)
if (!apply) { console.log('\nReport only. Add `apply` to restore them.'); process.exit(0) }

let sessions = 0, bookings = 0
for (const s of past) {
  const ref = db.collection('classSessions').doc(s.id)
  if ((await ref.get()).exists) { console.log(`   ${s.id} is already there, left alone`); continue }
  await ref.set(revive(s.data))
  sessions++
  for (const booking of s.bookings) { await ref.collection('bookings').doc(booking.id).set(revive(booking.data)); bookings++ }
}
console.log(`\nRestored ${sessions} sessions and ${bookings} bookings. Step stays off the timetable from here on.`)
