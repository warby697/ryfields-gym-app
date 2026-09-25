// One-off tidy-up of members Paul has confirmed, 2026-08-24.
//
//   1. Erica Burton, Libby Wallwork and Evie Fogg pay £10 a month by Direct Debit
//      but their records carry no membership type, so the app cannot tell what
//      they are. Put them on the teen plan at the price they actually pay.
//   2. Erica's Direct Debit is in Helen Burton's name, so link her as the adult.
//   3. Ellie Eyres exists twice. Both point at one Direct Debit, so she is counted
//      twice and pays once. Keep the record carrying her login, retire the other.
//
// Reports first. Add `apply` to write.
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore(), apply = process.argv.includes('apply')

const byNumber = async number => {
  const found = await db.collection('members').where('memberNumber', '==', number).get()
  if (found.empty) throw new Error(`${number} not found`)
  return found.docs[0]
}

const TEENS = ['RYF-1097', 'RYF-1099', 'RYF-1098']
const KEEP = 'RYF-1078', DROP = 'RYF-1087'

// Never retire a record without seeing what would go with it.
const attachments = async member => {
  const counts = {}
  for (const name of ['visits', 'payments', 'shopOrders', 'dayPasses', 'eventTickets']) {
    const field = name === 'dayPasses' ? 'purchasedByMemberId' : 'memberId'
    try { counts[name] = (await db.collection(name).where(field, '==', member.id).get()).size } catch { counts[name] = '?' }
  }
  return counts
}

console.log('=== teens to put on the teen plan at £10 ===')
const teens = []
for (const number of TEENS) {
  const member = await byNumber(number)
  teens.push(member)
  console.log(`  ${number} ${member.get('firstName')} ${member.get('lastName')}  dob=${member.get('dob')}  type now=${member.get('membershipTypeId') || 'NONE'}  price now=${member.get('priceMinor') ?? '-'}`)
}
const helen = await byNumber('RYF-1074')
console.log(`\n  responsible adult for Erica: ${helen.get('memberNumber')} ${helen.get('firstName')} ${helen.get('lastName')}`)
console.log('  Libby and Evie have no parent on the system, so they are left unlinked.')

const keep = await byNumber(KEEP), drop = await byNumber(DROP)
console.log('\n=== duplicate Ellie Eyres ===')
for (const [label, member] of [['KEEP', keep], ['RETIRE', drop]]) {
  const counts = await attachments(member)
  console.log(`  ${label}  ${member.get('memberNumber')}  dob=${member.get('dob')}  login=${member.get('authUid') ? 'yes' : 'no'}  ` +
    Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' '))
}

if (!apply) { console.log('\nReport only. Add `apply` to make the changes.'); process.exit(0) }

console.log('')
for (const member of teens) {
  await member.ref.update({
    membershipTypeId: 'teen', membershipTypeName: 'Teen Gym', priceMinor: 1000,
    ...(member.get('memberNumber') === 'RYF-1097' ? { linkedAdultMemberId: helen.id } : {}),
    needsReview: false, reviewReason: null, updatedAt: FieldValue.serverTimestamp() })
  console.log(`  ${member.get('memberNumber')} ${member.get('firstName')} ${member.get('lastName')} -> Teen Gym, £10`)
}

// Retire rather than delete: she is a real person and the record may hold history
// we have not thought of. Marked so it drops out of the live counts.
await drop.ref.update({
  membershipStatus: 'cancelled', needsReview: false,
  reviewReason: `Duplicate of ${KEEP}, retired 2026-08-24`,
  mergedIntoMemberId: keep.id, updatedAt: FieldValue.serverTimestamp() })
await drop.ref.collection('statusHistory').add({
  from: 'active', to: 'cancelled', reason: `Duplicate of ${KEEP}`, source: 'tidy-known-members',
  effectiveAt: FieldValue.serverTimestamp() })
console.log(`  ${DROP} retired as a duplicate of ${KEEP}`)
console.log('\nDone.')
