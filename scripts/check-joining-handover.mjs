// Checks what actually happened when somebody joined: the card payment, the
// Direct Debit, and whether the handover dates line up. Read only.
//
//   node scripts/check-joining-handover.mjs RYF-1172
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const memberNumber = process.argv[2]
if (!memberNumber) { console.error('Give me a member number, e.g. RYF-1172'); process.exit(1) }

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()
const when = v => (typeof v?.toDate === 'function' ? v.toDate().toISOString().slice(0, 16).replace('T', ' ') : v ?? null)
const money = v => `£${(Number(v || 0) / 100).toFixed(2)}`

const found = await db.collection('members').where('memberNumber', '==', memberNumber).limit(1).get()
if (found.empty) { console.error(`No member with number ${memberNumber}`); process.exit(1) }
const m = found.docs[0]

console.log(`${memberNumber}  ${m.get('firstName')} ${m.get('lastName')}\n`)
console.log('MEMBERSHIP')
for (const f of ['membershipStatus', 'membershipTypeId', 'paymentProvider', 'needsDirectDebit', 'needsReview', 'reviewReason'])
  console.log(`   ${f.padEnd(24)} ${when(m.get(f))}`)

console.log('\nCARD')
for (const f of ['stripeCustomerId', 'stripeSubscriptionId', 'cardFirstMonthPaidAt', 'cardCoverUntil'])
  console.log(`   ${f.padEnd(24)} ${when(m.get(f))}`)

console.log('\nDIRECT DEBIT')
for (const f of ['gocardlessCustomerId', 'gocardlessMandateId', 'gocardlessSubscriptionId', 'directDebitStartsOn'])
  console.log(`   ${f.padEnd(24)} ${when(m.get(f))}`)

const payments = await db.collection('payments').where('memberId', '==', m.id).get()
console.log(`\nPAYMENTS RECORDED (${payments.size})`)
for (const p of payments.docs)
  console.log(`   ${String(p.get('provider')).padEnd(11)} ${money(p.get('amountMinor'))} ${String(p.get('purpose') || p.get('status') || '')} ${when(p.get('createdAt')) || ''}`)

const history = await m.ref.collection('statusHistory').orderBy('effectiveAt').get()
console.log(`\nWHAT HAPPENED (${history.size})`)
for (const h of history.docs)
  console.log(`   ${when(h.get('effectiveAt'))}  ${h.get('from') || '-'} -> ${h.get('to')}  ${h.get('reason') || ''}`)

const subs = await db.collection('subscriptions').where('memberId', '==', m.id).get()
console.log(`\nSUBSCRIPTIONS ON FILE (${subs.size})`)
for (const s of subs.docs)
  console.log(`   ${String(s.get('provider')).padEnd(11)} ${s.id} ${s.get('status')} ${money(s.get('amountMinor'))}`)

// The whole point of the design: the card stops the day the Direct Debit starts.
const ddStarts = m.get('directDebitStartsOn'), cardUntil = m.get('cardCoverUntil')
console.log('\nHANDOVER')
if (!m.get('cardFirstMonthPaidAt')) console.log('   No card payment recorded, so there is nothing to hand over yet.')
else if (!m.get('gocardlessSubscriptionId')) console.log('   First month paid by card, Direct Debit not set up yet.')
else if (ddStarts && cardUntil && ddStarts === cardUntil) console.log(`   Direct Debit starts ${ddStarts} and the card is covered to the same date. Correct.`)
else if (!ddStarts) console.log('   Direct Debit is set up but no start date was recorded: GoCardless would not take the date we asked for, so it took its earliest instead. Check the date in GoCardless.')
else console.log(`   MISMATCH: Direct Debit starts ${ddStarts} but the card is covered to ${cardUntil}.`)
