import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// A bounced Direct Debit is normally nothing: GoCardless re-presents it a few
// days later and it goes through. So the member gets told not to worry, and
// Paul only hears about it once the retries have clearly stopped working.
const webhook=readFileSync('netlify/functions/gocardless-webhook.ts','utf8')
const emails=readFileSync('netlify/functions/email-dispatch.ts','utf8')

describe('bounced payments',()=>{
  it('tells the member it will retry rather than telling them off',()=>{
    expect(emails).toContain('Your bank will try again automatically in a few days')
    expect(emails).toContain('There’s nothing you need to do')
    // The old copy sent people off to check their bank details for a payment
    // that was about to succeed on its own.
    expect(emails).not.toContain('Please check the app and your bank details')
  })

  it('counts the run of failures and clears it on any success',()=>{
    expect(webhook).toContain("updates.failedPaymentRun = run")
    expect(webhook).toContain("if (event.action === 'confirmed' || event.action === 'paid_out') updates.failedPaymentRun = 0")
  })

  it('warns Paul on the third bounce, not the first',()=>{
    expect(webhook).toContain('if (run >= 3)')
    expect(webhook).toContain('updates.needsReview = true')
    // Keyed on the run so he is told once per escalation, not once per webhook.
    expect(webhook).toContain('`bounced-3-${member.id}-${run}`')
  })
})
