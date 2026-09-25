import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Suspending holds the money as well as the membership, and the door is what
// brings a suspended member back. Cancelling stops the money for good and is
// the only one of the two that emails the member.
const control=readFileSync('functions/src/callable/membershipControl.ts','utf8')
const providers=readFileSync('functions/src/shared/paymentProviders.ts','utf8')
const checkin=readFileSync('functions/src/callable/checkin.ts','utf8')
const api=readFileSync('netlify/functions/api.ts','utf8')
const emails=readFileSync('netlify/functions/email-dispatch.ts','utf8')
const scan=readFileSync('netlify/functions/email-trigger-scan.ts','utf8')
const profile=readFileSync('src/features/members/MemberProfile.tsx','utf8')

describe('suspending a membership',()=>{
  it('is reachable from the staff area',()=>{
    for(const name of ['suspendMembership','cancelMembership','restartMembershipForMember'])expect(api).toContain(`'${name}'`)
    expect(profile).toContain('MembershipControls')
  })
  it('pauses the Direct Debit with no end date',()=>{
    expect(providers).toContain("/actions/pause")
    // No pause_cycles: GoCardless holds it until we resume, however long that is.
    expect(providers).not.toContain('pause_cycles')
    expect(control).toContain('pausePayments')
  })
  it('keeps them flagged so they get chased',()=>{
    expect(control).toContain('needsReview: true, reviewReason: `Suspended: ${reason}`')
  })
  it('never emails the member about a suspension',()=>{
    expect(scan).not.toContain("to==='suspended'")
  })
})

describe('coming back',()=>{
  it('restarts by itself when a suspended member scans in',()=>{
    expect(checkin).toContain("const wasSuspended=status==='suspended'")
    expect(checkin).toContain('||wasSuspended')
    expect(checkin).toContain("await restartMembership(memberId,'Came back in and scanned at the door',null)")
  })
  it('still lets them in if the payment provider will not play',()=>{
    expect(control).toMatch(/catch \(error\)[\s\S]{0,400}Payments could not be restarted automatically/)
  })
})

describe('cancelling a membership',()=>{
  it('stops the payments and does not need chasing afterwards',()=>{
    expect(providers).toContain('/actions/cancel')
    expect(control).toContain('cancellationAcknowledged: true')
  })
  it('sends a friendly goodbye that invites them back',()=>{
    const copy=emails.slice(emails.indexOf("case'membership_cancelled'"),emails.indexOf("case'card_payment_failed'"))
    expect(copy).toContain('leave the light on')
    expect(copy).toContain('picking up where you left off')
    expect(copy).toContain('payments have been stopped')
  })
})

describe('the goodbye email',()=>{
  it('is sent by the cancel button itself',()=>{
    // The status watcher needs a query this project cannot run, which is why no
    // membership email has ever reached a member. Do not rely on it.
    expect(control).toContain("kind: 'membership_cancelled'")
    expect(control).toContain('queueEmail')
  })
})

// Joining by card means a member can be on a card subscription and a Direct
// Debit at once for one month, while the handover happens. Acting on only one of
// them would leave money still going out of somebody's account.
describe('members who are mid handover',()=>{
  const control=readFileSync('functions/src/callable/membershipControl.ts','utf8')
  const scan=readFileSync('netlify/functions/email-trigger-scan.ts','utf8')
  it('pauses, cancels and restarts both the Direct Debit and the card',()=>{
    for(const block of ['pausePayments','stopPayments']){
      const body=control.slice(control.indexOf(`async function ${block}`),control.indexOf('}\n\n',control.indexOf(`async function ${block}`)))
      expect(body).toContain('liveCard(member)')
      // Not "else if": both have to be dealt with, not whichever comes first.
      expect(body).not.toContain('} else if (stripeId)')
    }
    expect(control).toContain('const card = await liveCard(member)')
    expect(control).toContain('resumeStripe(card)')
  })
  it('leaves a card subscription that has already finished alone',()=>{
    expect(control).toContain("const STRIPE_DONE = ['canceled', 'incomplete_expired']")
    expect(control).toContain('readStripe(id).catch(() => null)')
  })
  it('stops chasing a cancelled member for a Direct Debit',()=>{
    expect(control).toContain('needsDirectDebit: false,')
    expect(scan).toContain("if(!['active','payment_failed'].includes(String(person.get('membershipStatus')||'')))continue")
  })
})
