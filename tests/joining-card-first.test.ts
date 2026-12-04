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
  it('charges monthly (yearly for Annual), so a missing Direct Debit still gets paid',()=>{
    expect(joining).toContain("mode: 'subscription'")
    expect(joining).toContain("'line_items[0][price_data][recurring][interval]': yearly ? 'year' : 'month'")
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
    expect(gcHook).toContain('start_date: on')
    expect(gcHook).toContain('startsOn = startDate')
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
    expect(portal).toContain('needsDD=member.needsDirectDebit===true')
    expect(portal).toContain('your card is simply charged again on the same date each month')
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
    expect(portal).toContain('awaitingFirstPayment?(grownUpPays?')
    expect(portal).toContain('onClick={payFirstMonth}')
    // One box for the membership, carrying its own next step. Not a summary plus
    // a panel underneath repeating it.
    expect(portal.split('panel membership-summary').length-1).toBe(1)
    expect(portal).not.toContain('panel dd-setup')
    expect(portal).not.toContain('panel payment-retry')
  })
  it('gives a cancelled member one prompt, not two',()=>{
    // The summary box at the top already says where they stand, so the second
    // panel underneath was saying the same thing twice.
    expect(portal).not.toContain('payment-retry cancelled')
    expect(portal).toContain("cancelled?'Restart my membership':'Choose a membership'")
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

// A teen goes the same way as an adult, except the grown-up on the account is the
// one paying: £10 on the card now, then it joins their Direct Debit.
describe('teens',()=>{
  const members=readFileSync('functions/src/callable/members.ts','utf8')
  it('lets the adult on the account pay for them',()=>{
    expect(joining).toContain("member.get('linkedAdultMemberId') === callerMemberId")
    expect(joining).toContain('customer_email: payerEmail')
  })
  it('sends the receipt to whoever paid',()=>{
    expect(joining).toContain("if (!isTheirOwn && callerMemberId)")
    expect(joining).toContain("'metadata[paid_by_member_id]'")
  })
  it('asks the family panel for the card first, Direct Debit after',()=>{
    const list=portal.slice(portal.indexOf('className="family-list"'))
    const row=list.slice(0,list.indexOf('</ul>'))
    expect(row).toContain('Pay their first month')
    expect(row).toContain('Set up their Direct Debit')
    expect(members).toContain("needsDirectDebit:d.get('needsDirectDebit')===true")
  })
  it('does not ask a young person for a card themselves',()=>{
    expect(portal).toContain('The grown-up on your account pays this one')
  })
})

// Everything the audit turned up. Each of these was a way for a member to end up
// paying twice, paying nothing, or being told about money at the wrong address.
describe('the payment paths, tightened',()=>{
  const dd=readFileSync('functions/src/callable/directDebit.ts','utf8')
  const outbox=readFileSync('functions/src/shared/emailOutbox.ts','utf8')
  const control=readFileSync('functions/src/callable/membershipControl.ts','utf8')
  it('creates the Direct Debit before stopping the card, never the other way round',()=>{
    expect(gcHook.indexOf('const create = (on: string | null)')).toBeLessThan(gcHook.indexOf("cancel_at_period_end: 'true'"))
    expect(gcHook).toContain('if (cardSubscription && msnap.get(\'needsDirectDebit\') === true)\n          await stripeCall')
  })
  it('falls back to the earliest date GoCardless will take',()=>{
    expect(gcHook).toContain('startsOn = null')
    expect(gcHook).toContain('sub = await create(null)')
  })
  it('will not set up a Direct Debit before the first month is paid',()=>{
    expect(dd).toContain("=== 'pending_payment' && !snap.get('cardFirstMonthPaidAt')")
  })
  it('will not take the first month twice',()=>{
    expect(joining).toContain("if (already && member.get('cardFirstMonthPaidAt'))")
  })
  it('does not park a failed Direct Debit instruction in "suspended"',()=>{
    // Suspended now means paused by staff, and the door restarts those on sight.
    expect(gcHook).toContain("event.action === 'failed' && cur !== 'cancelled') { to = 'payment_failed'")
    expect(gcHook).not.toContain("to = 'suspended'; reason = 'GoCardless mandate failed'")
  })
  it('sends money emails to whoever is paying',()=>{
    expect(outbox).toContain('export function billingEmail')
    expect(outbox).toContain("if (!member.get('linkedAdultMemberId')) return own")
    expect(stripeHook).toContain('to: billingEmail(member)')
    expect(scan).toContain('to:billingEmail(person)')
    expect(control).toContain('to: billingEmail(member)')
  })
  it('never sends a paying member to localhost or the old address',()=>{
    for(const source of [readFileSync('functions/src/callable/shop.ts','utf8'),dd,joining])
      expect(source).not.toContain("APP_BASE_URL||'http://localhost:8888'")
    expect(dd).not.toContain("'https://ryfields-gym.netlify.app'")
  })
})

// Nothing on the site should still promise a first payment in a few days.
describe('what we tell people',()=>{
  it('does not promise a first collection within 7 working days any more',()=>{
    for(const source of ['src/features/portal/MemberPortal.tsx','src/features/portal/MemberShopPage.tsx','src/features/legal/LegalPages.tsx','netlify/functions/email-dispatch.ts'])
      expect(readFileSync(source,'utf8')).not.toContain('first payment can take up to 7 working days')
  })
  it('tells a card joiner the Direct Debit is for next month',()=>{
    expect(portal).toContain('Your first month is already paid')
    expect(readFileSync('src/features/legal/LegalPages.tsx','utf8')).toContain('Your first payment is taken by card when you join, so your membership starts straight away')
  })
})

// Money has to be counted once, and a refund has to find the payment it refunds.
describe('the books',()=>{
  it('records one payment per payment, not one per Stripe event',()=>{
    // Joining wrote a record keyed by the subscription and Stripe's invoice event
    // then wrote another for the same money. Both key on the invoice now.
    expect(stripeHook).toContain("doc(String(obj.invoice||obj.subscription||obj.id))")
    expect(stripeHook).not.toContain("doc(String(obj.subscription||obj.id))")
  })
  it('finds the payment when a membership card payment is refunded',()=>{
    expect(stripeHook).toContain("if((!payments||payments.empty)&&invoiceId)")
  })
})

// Sheila Eyres joined and paid on 15 October 2026. The next morning two checkout
// attempts she had abandoned expired, Stripe said so, and the app cancelled the
// membership she had paid for.
describe('abandoned payment attempts',()=>{
  it('only lets the subscription they pay on change their membership',()=>{
    expect(stripeHook).toContain("if (event.type.startsWith('customer.subscription.'))")
    expect(stripeHook).toContain("const theirs = String(member.get('stripeSubscriptionId') || '')")
    expect(stripeHook).toContain('if (theirs && thisOne && theirs !== thisOne)')
  })
  it('checks before anything is decided, not after',()=>{
    expect(stripeHook.indexOf("event.type.startsWith('customer.subscription.')")).toBeLessThan(stripeHook.indexOf('switch (event.type)'))
  })
  it('records which subscription an event was about',()=>{
    // Nobody could tell from the records which subscription expired.
    expect(stripeHook).toContain('objectId: obj.id || null')
  })
})

// Staff can sign someone up in person with a later first payment: Direct Debit only,
// no card, nothing collected before the date they chose.
describe('starting on a chosen date',()=>{
  const dd=readFileSync('functions/src/callable/directDebit.ts','utf8')
  it('is only something staff can set up, and only a week to six weeks ahead',()=>{
    expect(dd).toContain('export const scheduleMembershipStart')
    expect(dd).toContain('requireStaff(request)')
    expect(dd).toContain('days < 7 || days > 45')
    expect(api).toContain("'scheduleMembershipStart'")
  })
  it('lets that member set up the Direct Debit without a card first',()=>{
    expect(dd).toContain("!snap.get('scheduledDirectDebitStart')")
  })
  it('collects nothing before the chosen date',()=>{
    expect(gcHook).toContain("msnap.get('scheduledDirectDebitStart')")
    expect(gcHook).toContain('startDate = scheduledStart')
    expect(gcHook).toContain('scheduledDirectDebitStart: null')
  })
  it('tells the member what to do and when they pay',()=>{
    expect(portal).toContain("scheduledStart?'Set up your Direct Debit'")
    expect(portal).toContain('Your first payment is taken on')
  })
})
