import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ageOn } from '../functions/src/shared/familyAdd'

const read = (p: string) => readFileSync(p, 'utf8')
describe('family add-on', () => {
  it('works out age on the day', () => {
    const now = Date.UTC(2026, 11, 4)
    expect(ageOn('2013-12-04', now)).toBe(13)
    expect(ageOn('2013-12-05', now)).toBe(12)
    expect(ageOn('1980-01-01', now)).toBe(46)
  })
  it('only makes the account once paid, from the webhook', () => {
    const hook = read('netlify/functions/stripe-webhook.ts')
    expect(hook).toContain("metadata.kind==='family_add'")
    expect(hook).toContain('completeFamilyAdd(')
    expect(read('functions/src/callable/family.ts')).not.toContain("collection('members').doc(r.memberId).set")
  })
  it('keeps Family off self sign-up and on the staff screen', () => {
    expect(read('src/features/onboarding/Onboarding.tsx')).toContain("p.id!=='family'")
    expect(read('src/features/members/SignUpInPersonPage.tsx')).toContain("form.membershipTypeId === 'family'")
  })
  it('runs the payer-left check hourly', () => {
    expect(read('netlify/functions/family-check.ts')).toContain("schedule: '15 * * * *'")
  })
})
import { ageInMonths, FAMILY_MIN_MONTHS } from '../functions/src/shared/familyAdd'
describe('family age and Family Plus', () => {
  it('lets someone in from 12 and a half', () => {
    const now = Date.UTC(2026, 11, 4)
    expect(ageInMonths('2014-06-04', now)).toBeGreaterThanOrEqual(FAMILY_MIN_MONTHS)
    expect(ageInMonths('2014-06-05', now)).toBeLessThan(FAMILY_MIN_MONTHS)
  })
  it('only offers Family Plus to Gym Plus members', () => {
    const src = readFileSync('functions/src/shared/familyAdd.ts', 'utf8')
    expect(src).toContain("Family Plus is for members who are on Gym Plus themselves.")
    expect(readFileSync('src/features/portal/MemberPortal.tsx', 'utf8')).toContain("{plusPayer&&<div className=\"plan-toggle fam-plan\"")
  })
})
