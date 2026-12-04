import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Signing someone up in person: staff enter the details, then the same card and
// Direct Debit calls the app uses take the money. These guard the parts that
// matter if it is ever changed: staff only, nothing skipped, and wired up.
const callable = readFileSync('functions/src/callable/signUpInPerson.ts', 'utf8')
const page = readFileSync('src/features/members/SignUpInPersonPage.tsx', 'utf8')
const app = readFileSync('src/app/App.tsx', 'utf8')
const api = readFileSync('netlify/functions/api.ts', 'utf8')
const index = readFileSync('functions/src/index.ts', 'utf8')
const typed = readFileSync('src/components/TypedDateInput.tsx', 'utf8')

describe('sign up in person', () => {
  it('is staff only and records the terms were agreed', () => {
    expect(callable).toContain('requireStaff(request)')
    expect(callable).toContain('termsAccepted: z.literal(true)')
    expect(callable).toContain('termsAcceptedInPerson: true')
  })
  it('starts unpaid, so nobody trains before the first month is taken', () => {
    expect(callable).toContain("membershipStatus: 'pending_payment'")
  })
  it('checks the block list and refuses a second account for the same email', () => {
    expect(callable).toContain('assertNotBlocked')
    expect(callable).toContain('already has an account with that email')
  })
  it('keeps a teen under an existing adult and inside 13 to 17', () => {
    expect(callable).toContain('requiresGuardian')
    expect(callable).toContain('family ? months < 150 : (!Number.isFinite(age) || age < 13 || age > 17)')
  })
  it('is registered on the server and the api', () => {
    expect(index).toContain("signUpInPerson")
    expect(api).toContain("'signUpInPerson'")
  })
  it('takes the card first, then the Direct Debit, and only offers the second once the first is paid', () => {
    expect(page).toContain("'startMembershipCardCheckout'")
    expect(page).toContain("'startDirectDebit'")
    expect(page).toContain('disabled={!cardPaid || payBusy}')
  })
  it('has a page, a nav link and a place for the bank to send them back to', () => {
    expect(app).toContain('path="/sign-up"')
    expect(app).toContain('path="/payment/return"')
    expect(app).toContain("'/sign-up'")
  })
})

describe('typed date of birth', () => {
  it('puts the slashes in as they type and refuses a half-finished date', () => {
    expect(typed).toContain('withSlashes')
    expect(typed).toContain('setCustomValidity')
  })
})
