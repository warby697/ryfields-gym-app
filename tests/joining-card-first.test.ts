import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Joining takes the first month on a card, because a brand new Direct Debit
// collects nothing for 7 to 10 days and a joiner can train for a fortnight
// before it bounces. Thomas Worthington did exactly that: three failed
// collections, two months, no money.
const joining=readFileSync('functions/src/callable/joining.ts','utf8')
const stripeHook=readFileSync('netlify/functions/stripe-webhook.ts','utf8')
const gcHook=readFileSync('netlify/functions/gocardless-webhook.ts','utf8')
const shop=readFileSync('src/features/portal/MemberShopPage.tsx','utf8')
const portal=readFileSync('src/features/portal/MemberPortal.tsx','utf8')
const scan=readFileSync('netlify/functions/email-trigger-scan.ts','utf8')
const api=readFileSync('netlify/functions/api.ts','utf8')

describe('joining by card',()=>{
  it('is what the shop now does',()=>{
    expect(api).toContain("'startMembershipCardCheckout'")
    expect(shop).toContain("'startMembershipCardCheckout'")
    // The old route set up a Direct Debit first and hoped.
    expect(shop).not.toContain("'startDirectDebit')({memberId});if(!data.authorisationUrl)")
  })
  it('charges monthly, so a missing Direct Debit still gets paid',()=>{
    expect(joining).toContain("mode: 'subscription'")
    expect(joining).toContain("'line_items[0][price_data][recurring][interval]': 'month'")
  })
  it('makes them a member the moment the card clears',()=>{
    expect(stripeHook).toContain("metadata.kind==='membership_start'")
    expect(stripeHook).toContain("membershipStatus:'active'")
    expect(stripeHook).toContain('needsDirectDebit:true')
  })
})

describe('handing over to Direct Debit',()=>{
  it('starts it the day the paid month ends',()=>{
    expect(gcHook).toContain('current_period_end')
    expect(gcHook).toContain('start_date: startDate')
  })
  it('stops the card at that same point, so never both',()=>{
    expect(gcHook).toContain("cancel_at_period_end: 'true'")
    expect(gcHook).toContain('needsDirectDebit: false')
  })
})

describe('chasing the Direct Debit',()=>{
  it('nudges them once, a few days after they join',()=>{
    expect(scan).toContain("where('needsDirectDebit','==',true)")
    expect(scan).toContain('finish-dd-${person.id}')
    expect(scan).toContain('3*86400000')
  })
  it('tells them in the app too',()=>{
    expect(portal).toContain('member.needsDirectDebit===true')
    expect(portal).toContain('your card will simply be charged again')
  })
})

describe('rejoining',()=>{
  it('does not let an old cancelled Direct Debit block a new one',()=>{
    expect(gcHook).toContain('stillRunning')
    expect(gcHook).toContain("!['cancelled', 'finished'].includes(String(current.status))")
  })
})

// Two older panels on the member's home screen still sent people straight to a
// Direct Debit: one for a half finished signup, one for a cancelled member who
// wanted back in. Both skipped the card, so both meant a week with no money.
describe('rejoining and finishing a signup',()=>{
  it('asks a half finished signup for the card, not a Direct Debit',()=>{
    const from=portal.indexOf('<h2>Pay your first month</h2>')
    const panel=portal.slice(from,portal.indexOf('</article>',from))
    expect(panel).toContain('payFirstMonth')
    expect(panel).not.toContain('setupDD')
  })
  it('gives a cancelled member one prompt, not two',()=>{
    // The summary box at the top already says where they stand, so the second
    // panel underneath was saying the same thing twice.
    expect(portal).not.toContain('payment-retry cancelled')
    expect(portal).toContain("cancelled?'Restart my membership':'Set up membership'")
    expect(portal).not.toContain('Your membership is on hold')
  })
  it('pays inside the app from the home screen too',()=>{
    expect(portal).toContain("'startMembershipCardCheckout'")
    expect(portal).toContain('<JoinCheckout')
  })
})

// The card subscription is meant to die at the end of the month it covered.
// Stripe announces that as "subscription deleted", which used to mean cancel the
// membership: every card joiner would have cancelled themselves a month later.
describe('the card subscription ending at handover',()=>{
  it('does not cancel a member who now pays by Direct Debit',()=>{
    const block=stripeHook.slice(stripeHook.indexOf("case 'customer.subscription.deleted'"))
    const body=block.slice(0,block.indexOf('break'))
    expect(body).toContain("member.get('gocardlessSubscriptionId')")
    expect(body).toContain('updates.stripeSubscriptionId = null')
  })
  it('ignores the card winding down on the updated event too',()=>{
    expect(stripeHook).toContain("cur !== 'cancelled' && !member.get('gocardlessSubscriptionId')")
  })
})
