import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Lynda Murawski joined on the £250 annual membership in August 2026 and was
// charged £250 on 2 September and £250 again on 30 September. Every Direct Debit
// we set up was created as monthly whatever the plan said, so an annual member
// was billed a year's fee every month.
const live=readFileSync('netlify/functions/gocardless-webhook.ts','utf8')
const older=readFileSync('functions/src/webhooks/gocardless.ts','utf8')

describe('how often a Direct Debit collects',()=>{
  it('follows the plan rather than assuming monthly',()=>{
    for(const source of [live,older]){
      expect(source).toContain('billingInterval')
      expect(source.replace(/ /g,'')).toContain("==='annual'?'yearly':'monthly'")
    }
  })
  it('never hard codes monthly again',()=>{
    expect(live).not.toContain("interval_unit: 'monthly', interval: 1")
    expect(older).not.toContain("interval_unit:'monthly',interval:1")
  })
  it('still collects monthly for a monthly plan',()=>{
    // The fallback when a plan does not say is monthly, which is what every
    // other member is on.
    for(const source of [live,older]) expect(source).toContain("billingInterval") && expect(source).toContain("'monthly'")
  })
})

// Lynda paid for a year in August. On 15 October her Direct Debit instruction was
// cancelled and the app cancelled her membership with it, even though she had
// already paid for the time she was getting.
describe('somebody who has paid a year up front',()=>{
  const hook=readFileSync('netlify/functions/gocardless-webhook.ts','utf8')
  it('keeps their membership when the Direct Debit goes',()=>{
    expect(hook).toContain("const paidUpTo = String(member.get('paidUpTo') || '')")
    expect(hook).toContain('if (prepaid) {')
  })
  it('flags it instead, saying when they will need a new one',()=>{
    expect(hook).toContain('they are paid up to')
    expect(hook).toContain('They will need a new Direct Debit before then')
  })
  it('still cancels a monthly member whose Direct Debit has gone',()=>{
    expect(hook).toContain("to = 'cancelled'")
    expect(hook).toContain('GoCardless mandate ${event.action}')
  })
})
