// Two records for one person: keep the right one, move anything useful across,
// and take the other off the lists.
//
// By default it marks the spare record as a duplicate rather than deleting it,
// because a member record cannot be got back once it is gone and this gym has
// lost data before. Add `delete` once you are happy, and it writes a backup
// first either way.
//
//   node scripts/merge-duplicate-member.mjs RYF-1206 RYF-1178          (report)
//   node scripts/merge-duplicate-member.mjs RYF-1206 RYF-1178 apply    (merge + mark)
//   node scripts/merge-duplicate-member.mjs RYF-1206 RYF-1178 delete   (and remove it)
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync, writeFileSync } from 'node:fs'

const [keepNumber, dropNumber] = process.argv.slice(2).filter(a => /^RYF-/i.test(a))
const apply = process.argv.includes('apply') || process.argv.includes('delete')
const hardDelete = process.argv.includes('delete')
if (!keepNumber || !dropNumber) { console.error('Give me the number to keep and the number to drop.'); process.exit(1) }

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const find = async number => {
  const found = await db.collection('members').where('memberNumber', '==', number).limit(1).get()
  if (found.empty) { console.error(`No member with number ${number}`); process.exit(1) }
  return found.docs[0]
}
const keep = await find(keepNumber), drop = await find(dropNumber)
if (keep.id === drop.id) { console.error('Those are the same record.'); process.exit(1) }

const activity = async member => {
  const [visits, orders, payments, teens] = await Promise.all([
    db.collection('visits').where('memberId', '==', member.id).get(),
    db.collection('shopOrders').where('memberId', '==', member.id).get(),
    db.collection('payments').where('memberId', '==', member.id).get(),
    db.collection('members').where('linkedAdultMemberId', '==', member.id).get(),
  ])
  return { visits: visits.size, orders: orders.size, payments: payments.size, teens: teens.size }
}
const [keepUse, dropUse] = await Promise.all([activity(keep), activity(drop)])
const label = (member, use) => `${member.get('memberNumber')} ${member.get('firstName')} ${member.get('lastName')}`
  + ` | ${member.get('membershipStatus')} | ${member.get('email') || 'no email'} | login ${member.get('authUid') ? 'yes' : 'no'}`
  + ` | visits ${use.visits} orders ${use.orders} payments ${use.payments} teens ${use.teens}`

console.log(`KEEP  ${label(keep, keepUse)}`)
console.log(`DROP  ${label(drop, dropUse)}`)

// Refuse to drop the one that is actually being used. Getting this backwards
// would throw away somebody's history.
const dropIsBusier = (dropUse.visits + dropUse.orders + dropUse.payments) > (keepUse.visits + keepUse.orders + keepUse.payments)
if (dropIsBusier) { console.error('\nSTOP. The record you want to drop has more history than the one you are keeping. Check the numbers.'); process.exit(1) }
if (dropUse.teens) { console.error('\nSTOP. Young people are linked to the record you want to drop. Move them first.'); process.exit(1) }
if (drop.get('gocardlessSubscriptionId') || drop.get('stripeSubscriptionId')) { console.error('\nSTOP. The record you want to drop still has a payment set up on it.'); process.exit(1) }

// Anything worth having that the keeper is missing.
const moves = {}
// The login matters most: without it they sign in and land on the wrong record.
if (drop.get('authUid') && !keep.get('authUid')) {
  moves.authUid = drop.get('authUid')
  // They sign in with the newer address, so that is the one to write to and the
  // one our emails should go to. The old address goes in the note.
  if (drop.get('email')) moves.email = drop.get('email')
}
for (const field of ['phone', 'dob', 'addressLine', 'postcode', 'email', 'nextOfKin', 'gocardlessCustomerId', 'gocardlessMandateId']) {
  const theirs = drop.get(field), ours = keep.get(field)
  const empty = ours === undefined || ours === null || ours === '' || (typeof ours === 'object' && !Object.keys(ours || {}).length)
  if (theirs && empty) moves[field] = theirs
}
console.log(`\nMOVING ACROSS: ${Object.keys(moves).length ? Object.keys(moves).join(', ') : 'nothing, the record you are keeping already has it all'}`)
console.log(`HISTORY TO REASSIGN: ${dropUse.visits} visits, ${dropUse.orders} orders, ${dropUse.payments} payments`)
console.log(hardDelete ? 'THEN: deleting the spare record' : 'THEN: marking the spare record as a duplicate, not deleting it')

if (!apply) { console.log('\nReport only. Add `apply` to do it, or `delete` to remove the spare record as well.'); process.exit(0) }

// Backup before anything changes, including the subcollections that a delete
// would otherwise leave orphaned.
const [notes, history] = await Promise.all([drop.ref.collection('notes').get(), drop.ref.collection('statusHistory').get()])
const stamp = new Date().toISOString().slice(0, 10)
const backup = `scripts/merged-${dropNumber}-${stamp}.json`
writeFileSync(backup, JSON.stringify({
  droppedFrom: dropNumber, keptAs: keepNumber, at: new Date().toISOString(),
  member: drop.data(), notes: notes.docs.map(d => d.data()), statusHistory: history.docs.map(d => d.data()),
}, null, 2))
console.log(`\nBacked up to ${backup}`)

if (Object.keys(moves).length) await keep.ref.update({ ...moves, updatedAt: FieldValue.serverTimestamp() })

// Visits, orders and payments belong to the person, not to the spare record, so
// they are pointed at the record being kept rather than thrown away with it.
let moved = 0
for (const name of ['visits', 'shopOrders', 'payments']) {
  const theirs = await db.collection(name).where('memberId', '==', drop.id).get()
  for (const doc of theirs.docs) {
    await doc.ref.update({ memberId: keep.id, mergedFromMemberNumber: dropNumber, updatedAt: FieldValue.serverTimestamp() })
    moved++
  }
}
if (moved) console.log(`Moved ${moved} visits, orders and payments onto ${keepNumber}.`)
await keep.ref.collection('notes').add({
  body: `Merged duplicate record ${dropNumber} into this one.`
    + (Object.keys(moves).length ? ` Brought across: ${Object.keys(moves).join(', ')}.` : '')
    + (drop.get('membershipStatus') ? ` That record was "${drop.get('membershipStatus')}".` : '')
    + (drop.get('email') && drop.get('email') !== keep.get('email') ? ` Their other email address was ${drop.get('email')}.` : '')
    + (moves.authUid ? ' Their app login came from that record, so signing in now brings them here.' : '')
    + ` Backup: ${backup}`,
  source: 'merge_duplicate', createdAt: FieldValue.serverTimestamp(),
})

if (hardDelete) {
  for (const doc of [...notes.docs, ...history.docs]) await doc.ref.delete()
  await drop.ref.delete()
  console.log(`${dropNumber} deleted. ${keepNumber} keeps the history.`)
} else {
  await drop.ref.update({
    duplicateOfMemberId: keep.id, duplicateOfMemberNumber: keepNumber,
    needsReview: false, reviewReason: null, updatedAt: FieldValue.serverTimestamp(),
  })
  console.log(`${dropNumber} marked as a duplicate of ${keepNumber}. Nothing deleted.`)
}
