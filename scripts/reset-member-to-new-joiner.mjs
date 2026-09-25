// Puts a member back to how they looked before they ever started joining, so the
// whole process can be tested from the top. Used on test accounts.
//
// It reports first and changes nothing without `apply`, and it refuses outright if
// the member has a live Direct Debit or card subscription, because wiping the
// membership while money is still being collected is how people get charged for
// something they are not getting.
//
//   node scripts/reset-member-to-new-joiner.mjs RYF-1172
//   node scripts/reset-member-to-new-joiner.mjs RYF-1172 apply
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

const memberNumber = process.argv[2]
const apply = process.argv.includes('apply')
if (!memberNumber) { console.error('Give me a member number, e.g. RYF-1172'); process.exit(1) }

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()

const found = await db.collection('members').where('memberNumber', '==', memberNumber).limit(1).get()
if (found.empty) { console.error(`No member with number ${memberNumber}`); process.exit(1) }
const member = found.docs[0]
const show = field => {
  const value = member.get(field)
  if (value === undefined || value === null || value === '') return null
  return typeof value?.toDate === 'function' ? value.toDate().toISOString().slice(0, 16).replace('T', ' ') : String(value)
}

console.log(`${memberNumber}  ${member.get('firstName')} ${member.get('lastName')}`)
const joining = ['membershipStatus', 'membershipTypeId', 'membershipTypeName', 'paymentProvider',
  'stripeCustomerId', 'stripeSubscriptionId', 'cardFirstMonthPaidAt', 'needsDirectDebit',
  'directDebitStartsOn', 'cardCoverUntil', 'gocardlessCustomerId', 'gocardlessMandateId',
  'gocardlessSubscriptionId', 'needsReview', 'reviewReason', 'classCredits']
for (const field of joining) { const v = show(field); if (v) console.log(`   ${field.padEnd(26)} ${v}`) }

const live = ['gocardlessSubscriptionId', 'stripeSubscriptionId'].filter(f => show(f))
// This script cannot see GoCardless or Stripe, so it will not guess. A human has to
// confirm the subscription is stopped, and `stopped` on the command line is that
// confirmation. Wiping a membership while money is still being collected is how
// somebody ends up paying for something they are not getting.
if (live.length && !process.argv.includes('stopped')) {
  console.log(`\nSTOP. This member still has: ${live.join(' and ')}.`)
  console.log('Cancel it at the provider, or with the Cancel membership button in the staff area,')
  console.log('then run this again with `stopped` on the end to confirm that is done.')
  process.exit(1)
}
if (live.length) console.log('\nTaking your word for it that the subscription above is cancelled.')

const reset = {
  membershipStatus: 'none',
  membershipTypeId: FieldValue.delete(), membershipTypeName: FieldValue.delete(),
  paymentProvider: FieldValue.delete(), stripeCustomerId: FieldValue.delete(),
  cardFirstMonthPaidAt: FieldValue.delete(), needsDirectDebit: FieldValue.delete(),
  directDebitStartsOn: FieldValue.delete(), cardCoverUntil: FieldValue.delete(),
  gocardlessCustomerId: FieldValue.delete(), gocardlessMandateId: FieldValue.delete(),
  gocardlessBillingRequestId: FieldValue.delete(), paymentSetupStartedAt: FieldValue.delete(),
  gocardlessSubscriptionId: FieldValue.delete(), stripeSubscriptionId: FieldValue.delete(),
  cancelledAt: FieldValue.delete(), cancelReason: FieldValue.delete(), cancelledByUid: FieldValue.delete(),
  cancellationAcknowledged: FieldValue.delete(), suspendedAt: FieldValue.delete(), suspendReason: FieldValue.delete(),
  failedPaymentRun: FieldValue.delete(), lastFailedPaymentAt: FieldValue.delete(),
  classCredits: 0, needsReview: false, reviewReason: FieldValue.delete(),
  updatedAt: FieldValue.serverTimestamp(),
}

if (!apply) { console.log('\nReport only. Add `apply` to reset them to a brand new joiner.'); process.exit(0) }
await member.ref.update(reset)
await member.ref.collection('statusHistory').add({
  from: String(member.get('membershipStatus') || ''), to: 'none',
  reason: 'Reset to a brand new joiner for testing', source: 'script',
  effectiveAt: FieldValue.serverTimestamp(),
})
console.log(`\n${memberNumber} is back to a brand new joiner: no membership, no payment details, nothing to chase.`)
