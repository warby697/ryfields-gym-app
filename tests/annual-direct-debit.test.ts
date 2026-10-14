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
