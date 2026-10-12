import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import {blockKeys} from '../functions/src/shared/blocked'

// Thomas Worthington: five memberships in about a year, trained every time, seven
// failed collections between August and October 2026 and not one payment. He had
// no login, so coming back means a fresh account, which is why the block has to
// recognise the person rather than the record.
const blocked=readFileSync('functions/src/shared/blocked.ts','utf8')
const joining=readFileSync('functions/src/callable/joining.ts','utf8')
const dd=readFileSync('functions/src/callable/directDebit.ts','utf8')
const members=readFileSync('functions/src/callable/members.ts','utf8')
const checkin=readFileSync('functions/src/callable/checkin.ts','utf8')
const chase=readFileSync('functions/src/callable/chaseList.ts','utf8')
const profile=readFileSync('src/features/members/MemberProfile.tsx','utf8')
const api=readFileSync('netlify/functions/api.ts','utf8')

describe('recognising the person',()=>{
  it('reduces a mobile to one form however it is written',()=>{
    for(const written of ['07908213973','07908 213973','+447908213973','0044 7908 213973'])
      expect(blockKeys({phone:written}).phoneKey).toBe('447908213973')
  })
  it('matches a name regardless of spacing and capitals',()=>{
    expect(blockKeys({firstName:' Thomas ',lastName:'WORTHINGTON'}).nameKey).toBe('thomas worthington')
  })
  it('keeps the date of birth to the day',()=>{
    expect(blockKeys({dob:'2001-03-19'}).dob).toBe('2001-03-19')
  })
  it('matches on email, or mobile, or name with date of birth',()=>{
    expect(blocked).toContain('sameEmail || samePhone || samePerson')
    // Harry Worthington pays on time every month and must not be caught by a
    // shared surname.
    expect(blocked).toContain("String(doc.get('nameKey') || '') === keys.nameKey && String(doc.get('dob') || '') === keys.dob")
  })
})

describe('where the block bites',()=>{
  it('stops them starting a membership, by card or Direct Debit',()=>{
    expect(joining).toContain("assertNotBlocked(db, {")
    expect(dd).toContain('assertNotBlocked(db,')
    expect(members).toContain("'start a membership'")
  })
  it('stops them at the door',()=>{
    expect(checkin).toContain("'check in at the door'")
    // Before the transaction, so a staff search cannot let them through either.
    expect(checkin.indexOf('assertNotBlocked')).toBeLessThan(checkin.indexOf('const outcome=await db.runTransaction'))
  })
  it('tells them to speak to a person, not why',()=>{
    expect(blocked).toContain('Please have a word with Paul or Becky at the gym')
    expect(blocked).not.toContain('banned')
  })
  it('tells Paul while they are still standing there',()=>{
    expect(blocked).toContain('ADMIN_EMAIL')
    expect(blocked).toContain('has just tried to')
    // One alert an hour rather than one per tap.
    expect(blocked).toContain("`blocked-attempt-${block.id}-${hour}`")
  })
})

describe('staff doing it themselves',()=>{
  it('has a block and an unblock the app can reach',()=>{
    expect(chase).toContain('export const blockPerson')
    expect(chase).toContain('export const unblockPerson')
    expect(api).toContain("'blockPerson'")
    expect(api).toContain("'unblockPerson'")
  })
  it('refuses to block somebody we could not recognise again',()=>{
    expect(chase).toContain('there is nothing to recognise them by next time')
  })
  it('lifts a block rather than deleting it, so there is a record',()=>{
    expect(chase).toContain('liftedAt: FieldValue.serverTimestamp()')
  })
  it('can block somebody who has already cancelled',()=>{
    expect(profile).toContain('Block from rejoining')
    expect(profile).toContain("if(cancelled&&!blocked&&mode!=='block')")
  })
})
