// December 2026 price rise for NEW members: Gym 25 -> 30 a month, Annual 250 -> 300 a year.
// Gym Plus stays 40. Current members keep what they pay: their price is written onto their
// own record first, so nothing that reads the plan price can move them to the new one.
//
//   node scripts/price-rise-dec-2026.mjs          (report)
//   node scripts/price-rise-dec-2026.mjs apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'
const apply = process.argv.includes('apply')
initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const NEW = { gym: 3000, annual: 30000 }
const KEEP = ['active', 'payment_failed', 'suspended', 'paused', 'frozen']
const types = Object.fromEntries((await db.collection('membershipTypes').get()).docs.map(d => [d.id, d.data()]))
for (const id of Object.keys(NEW)) console.log(`${id}: now ${types[id]?.priceMinor}, description "${types[id]?.description || ''}"`)
const members = await db.collection('members').get()
const lock = members.docs.filter(m => NEW[m.get('membershipTypeId')] && KEEP.includes(String(m.get('membershipStatus'))) && !(typeof m.get('priceMinor') === 'number' && m.get('priceMinor') > 0))
const already = members.docs.filter(m => NEW[m.get('membershipTypeId')] && KEEP.includes(String(m.get('membershipStatus'))) && typeof m.get('priceMinor') === 'number')
console.log(`${lock.length} current Gym/Annual members to lock at today's price; ${already.length} already have their own price`)
if (!apply) process.exit(0)
for (let i = 0; i < lock.length; i += 400) {
  const b = db.batch()
  for (const m of lock.slice(i, i + 400)) b.update(m.ref, { priceMinor: Number(types[m.get('membershipTypeId')].priceMinor), priceLockedAt: FieldValue.serverTimestamp(), priceLockedReason: 'Dec 2026 price rise: kept on joining price' })
  await b.commit()
}
console.log('locked', lock.length)
if (process.argv.includes('prices')) {
  for (const [id, p] of Object.entries(NEW)) await db.collection('membershipTypes').doc(id).update({ priceMinor: p, ...(id === 'annual' ? { description: 'Unlimited gym plus one class a week, billed yearly (save £60).' } : {}), updatedAt: FieldValue.serverTimestamp() })
  console.log('plan prices now', NEW)
}
