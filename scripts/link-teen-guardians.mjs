// Links teen memberships to the adult responsible for them, using the strongest
// available signal: they share an email address with exactly one adult member.
// Anything less certain is listed for a human rather than guessed at.
//
//   node scripts/link-teen-guardians.mjs          (preview)
//   node scripts/link-teen-guardians.mjs apply    (write the links)
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore(), apply = process.argv.includes('apply')

const all = (await db.collection('members').get()).docs
const teens = all.filter(m => String(m.get('membershipTypeId')) === 'teen')
const adult = m => String(m.get('membershipTypeId') || '') !== 'teen' && String(m.get('membershipTypeId') || '') !== ''

const confident = [], needsAHuman = []
for (const teen of teens) {
  if (teen.get('linkedAdultMemberId')) continue
  const email = String(teen.get('email') || '').toLowerCase()
  const adults = email ? all.filter(m => m.id !== teen.id && adult(m) && String(m.get('email') || '').toLowerCase() === email) : []
  if (adults.length === 1) confident.push({ teen, guardian: adults[0] })
  else needsAHuman.push({ teen, why: adults.length ? `${adults.length} adults share that email` : 'no adult shares their email' })
}

console.log(`CONFIDENT LINKS (${confident.length}) - one adult shares the address:`)
for (const { teen, guardian } of confident)
  console.log(`  ${teen.get('memberNumber')} ${teen.get('firstName')} ${teen.get('lastName')}  ->  ${guardian.get('firstName')} ${guardian.get('lastName')} (${guardian.get('memberNumber')})`)
console.log(`\nLEFT FOR YOU (${needsAHuman.length}):`)
for (const { teen, why } of needsAHuman)
  console.log(`  ${teen.get('memberNumber')} ${teen.get('firstName')} ${teen.get('lastName')} - ${why}`)

if (!apply) { console.log('\nPreview only. Add `apply` to write the links.'); process.exit(0) }
for (const { teen, guardian } of confident)
  await db.collection('members').doc(teen.id).update({
    linkedAdultMemberId: guardian.id, guardianEmail: String(guardian.get('email') || '').toLowerCase(),
    updatedAt: FieldValue.serverTimestamp() })
console.log(`\nLinked ${confident.length}. The rest are untouched.`)
