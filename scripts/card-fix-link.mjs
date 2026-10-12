// Gives a member a fresh link to put a new card on, for when you are talking to
// them somewhere the app cannot reach, like Facebook or in person.
//
// The link opens Stripe's own card page, so their card details never touch us.
// It lasts 14 days, works without logging in, and any older link for them is
// scrapped so there is only ever one live at a time.
//
// Treat it like a password: send it straight to them, never post it anywhere
// public, because anyone holding it can see and change their billing.
//
//   node scripts/card-fix-link.mjs RYF-1041
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

const number = process.argv[2]
if (!number) { console.error('Give me a member number, e.g. RYF-1041'); process.exit(1) }

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()

const found = await db.collection('members').where('memberNumber', '==', number).limit(1).get()
if (found.empty) { console.error(`No member with number ${number}`); process.exit(1) }
const member = found.docs[0]
const name = `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim()
const customerId = String(member.get('stripeCustomerId') || '')
if (!customerId) {
  console.error(`${name} has no card on file with us, so there is nothing to replace.`)
  console.error('They pay by Direct Debit or not at all, so a card link would only confuse them.')
  process.exit(1)
}

// Only one live link each, so an old one in an old message cannot be used later.
const existing = await db.collection('cardFixLinks').where('memberId', '==', member.id).get()
for (const link of existing.docs) await link.ref.delete()

const token = randomBytes(32).toString('base64url')
await db.collection('cardFixLinks').doc(createHash('sha256').update(token).digest('hex')).set({
  memberId: member.id, memberNumber: number,
  expiresAt: Timestamp.fromMillis(Date.now() + 14 * 86400000),
  issuedBy: 'staff_by_hand', createdAt: FieldValue.serverTimestamp(),
})
await member.ref.collection('notes').add({
  body: 'Issued a new card link by hand, valid 14 days. Any previous link was scrapped.',
  source: 'card_fix_link', createdAt: FieldValue.serverTimestamp(),
})

const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')
console.log(`\n${name} (${number}) - link valid until ${new Date(Date.now() + 14 * 86400000).toLocaleDateString('en-GB')}`)
console.log(`\n${base}/.netlify/functions/fix-card?token=${token}\n`)
console.log(`Older links for ${name} have been scrapped: ${existing.size} removed.`)
