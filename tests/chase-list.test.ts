import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import {whatsappNumber} from '../functions/src/callable/chaseList'

// 95 of 151 paying members had never scanned in, and 24 of the 28 who cancelled
// in September had never been in once. So the job is getting people through the
// door, and the chase list is how Paul works through them by hand.
const chase=readFileSync('functions/src/callable/chaseList.ts','utf8')
const page=readFileSync('src/features/members/ChasePage.tsx','utf8')
const scan=readFileSync('netlify/functions/email-trigger-scan.ts','utf8')
const dispatch=readFileSync('netlify/functions/email-dispatch.ts','utf8')
const api=readFileSync('netlify/functions/api.ts','utf8')
const index=readFileSync('functions/src/index.ts','utf8')

describe('phone numbers for WhatsApp',()=>{
  it('takes a UK mobile however it is written',()=>{
    for(const written of ['07761 123456','07761123456','+447761123456','447761123456','0044 7761 123456','(07761) 123 456'])
      expect(whatsappNumber(written)).toBe('447761123456')
  })
  it('refuses a landline, because WhatsApp cannot reach one',()=>{
    // The gym's own number is a landline, which is how we know this matters.
    expect(whatsappNumber('01925 123456')).toBeNull()
    expect(whatsappNumber('0161 4961234')).toBeNull()
  })
  it('copes with nothing on file',()=>{
    expect(whatsappNumber('')).toBeNull()
    expect(whatsappNumber(null)).toBeNull()
    expect(whatsappNumber(undefined)).toBeNull()
  })
})

describe('the chase list',()=>{
  it('is staff only and reachable from the app',()=>{
    expect(chase).toContain('requireStaff(request)')
    expect(index).toContain('chaseList')
    expect(api).toContain("'chaseList'")
    expect(api).toContain("'markChased'")
  })
  it('sorts the longest payers who never come in to the top',()=>{
    expect(chase).toContain("rows.sort((a, b) => Number(b.payingSince || 0) - Number(a.payingSince || 0))")
  })
  it('leaves somebody alone for a month once they have been spoken to',()=>{
    expect(chase).toContain('if (chased > now - 30 * DAY) continue')
  })
  it('groups people by what is actually wrong',()=>{
    for(const group of ['new_not_been','never_been','quiet','unfinished']) expect(chase).toContain(group)
  })
  it('only counts a member as quiet once they have been in and stopped',()=>{
    expect(chase).toContain('else if (paying && seen && seen < now - 21 * DAY)')
  })
  it('sends from his phone, so replies come back to him',()=>{
    expect(page).toContain('https://wa.me/${row.whatsapp}?text=')
    expect(page).toContain('Send email')
  })
  it('says when a young person is on the list, so the adult gets the message',()=>{
    expect(page).toContain('message the adult on their account')
  })
})

describe('the automatic nudges',()=>{
  it('chases a new member who has not been in, at three days and at ten',()=>{
    expect(scan).toContain("kind:'first_visit_nudge'")
    expect(scan).toContain("kind:'not_been_yet'")
    // Never both in one go for somebody who is already ten days old.
    expect(scan).toContain('if(age>10*86400000)await queueEmail(db,`not-been-yet-')
  })
  it('does not nudge somebody who has been in',()=>{
    expect(scan).toContain('if(beenIn)continue')
  })
  it('finally chases accounts that never picked a membership',()=>{
    expect(scan).toContain("kind:'account_unfinished'")
    expect(scan).toContain("status==='none'")
    // Day pass buyers are customers, not abandoned signups.
    expect(scan).toContain("where('status','==','paid')")
  })
  it('sends all three to whoever pays, so a teen does not get them',()=>{
    const block=scan.slice(scan.indexOf('const fortnight='),scan.indexOf('const joinCutoff='))
    expect(block).toContain('billingEmail(person)')
  })
  it('has words to send',()=>{
    for(const kind of ['first_visit_nudge','not_been_yet','account_unfinished']) expect(dispatch).toContain(`case'${kind}'`)
  })
  it('offers a pause instead of a cancellation when somebody has gone cold',()=>{
    expect(dispatch).toContain('we can pause your membership instead')
  })
})

// All the app knows is who scanned in at the door. Chasing somebody who has been
// training without scanning would be both wrong and annoying, and we would never
// find out they were doing it.
describe('people who train without scanning',()=>{
  it('says so in every "not seen you" message',()=>{
    for(const message of ['not scanned in yet',"not scanning, that's fine",'just not scanning, no problem at all'])
      expect(chase).toContain(message)
  })
  it('says so in both nudge emails, and asks them to tell us',()=>{
    expect((dispatch.match(/all we can see is who has scanned in at the door/g)||[]).length).toBe(2)
    expect(dispatch).toContain('let us know so we stop nudging you')
  })
})

// Bounced payments: chase the stuck ones, leave the ones the bank is retrying.
describe('payment problems',()=>{
  it('leaves a single recent bounce alone',()=>{
    expect(chase).toContain('bounces >= 2 || onCard || (lastBounce > 0 && lastBounce < now - 10 * DAY)')
  })
  it('separates a dead card from a bounced Direct Debit',()=>{
    expect(chase).toContain("group = onCard ? 'card_problem' : 'payment_stuck'")
    expect(page).toContain("id: 'card_problem'")
    expect(page).toContain("id: 'payment_stuck'")
  })
  it('offers a pause rather than letting failures pile up',()=>{
    expect(chase).toContain("we'll pause it rather than you having failed payments stacking up")
  })
  it('shows how many have bounced and when',()=>{
    expect(page).toContain('bounced {Number(row.bounces) === 1')
  })
})

// A wa.me link cannot choose between WhatsApp and WhatsApp Business, and picking
// the wrong one sends from Paul's personal number.
describe('which WhatsApp opens',()=>{
  it('warns him, and gives him a way round it',()=>{
    expect(page).toContain('whichever WhatsApp your phone chooses')
    expect(page).toContain('Copy message')
    expect(page).toContain('navigator.clipboard?.writeText')
  })
})

// Class pass buyers and duplicate records were showing up as people who never
// finished signing up. Dannii had two accounts, one with purchases and one empty,
// and it was the empty one on the list to chase.
describe('who is really an abandoned signup',()=>{
  it('counts anyone who has bought or paid anything as a customer',()=>{
    expect(chase).toContain("db.collection('shopOrders').get()")
    expect(chase).toContain("db.collection('payments').get()")
    expect(chase).toContain('const used = (id: string, credits: number) => visitCount.has(id) || spent.has(id) || credits > 0')
  })
  it('spots a second, empty record for somebody who already has one',()=>{
    expect(chase).toContain('looksLikeADuplicate')
    expect(chase).toContain("? 'tidy_up' : 'unfinished'")
  })
  it('does not call a young person a duplicate of the parent whose number they share',()=>{
    // A shared mobile only counts when the surname matches as well.
    expect(chase).toContain("if (!sameName && tidy(other.get('lastName')) !== surname) continue")
  })
  it('offers nothing to send for a record that just needs tidying',()=>{
    expect(page).toContain("id: 'tidy_up'")
    expect(page).toContain('Nothing to send. Check whether this is the same person as another record')
    expect(page).toContain('{row.tidyOnly ? null : row.whatsapp')
  })
})

// Louise has no WhatsApp, and a button that opens his mail app meant the message
// sat in drafts.
describe('sending the email from the app',()=>{
  it('sends it itself rather than opening his mail app',()=>{
    expect(page).toContain("'sendChaseEmail'")
    expect(page).not.toContain('href={`mailto:')
    expect(api).toContain("'sendChaseEmail'")
  })
  it('does not greet them twice',()=>{
    expect(chase).toContain("input.data.message.replace(")
  })
  it('sends a young person\u2019s to the adult who pays',()=>{
    const fn=chase.slice(chase.indexOf('export const sendChaseEmail'))
    expect(fn).toContain('billingEmail(member)')
  })
  it('gives the email a subject that suits the reason',()=>{
    expect(page).toContain('const SUBJECTS')
    expect(page).toContain("payment_stuck: 'Your Ryfields Gym payment'")
  })
})

// Once two records are merged, the spare is nobody's job.
describe('records already merged',()=>{
  it('drops off the list entirely',()=>{
    expect(chase).toContain("if (member.get('duplicateOfMemberId')) continue")
  })
})
