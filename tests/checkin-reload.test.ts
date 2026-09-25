import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Codes now last 30 days, and the member page checks in as soon as it loads. If
// the code stayed in the address, a phone reopening or refreshing that tab later
// checked the member in again (Lynda Murawski, three visits on 10 Sep 2026).
const page=readFileSync('src/features/portal/MemberPortal.tsx','utf8')

describe('member check-in page',()=>{
  it('removes the code from the address before using it',()=>{
    const start=page.indexOf('function MemberCheckIn(')
    const body=page.slice(start,start+900)
    const cleared=body.indexOf("window.history.replaceState(window.history.state,'',window.location.pathname)")
    const called=body.indexOf("httpsCallable(functions,'memberCheckIn')")
    expect(cleared).toBeGreaterThan(-1)
    expect(called).toBeGreaterThan(cleared)
  })
})

const backend=readFileSync('functions/src/callable/checkin.ts','utf8')
describe('check-in rules',()=>{
  it('allows one visit per member per day, except to mark a booked class',()=>{
    expect(backend).toContain("londonDateKey(at.toDate())===dateKey")
    expect(backend).toContain('if(alreadyToday&&!forClass)')
    // already-exists is treated as harmless, so it never lands on the problems log
    expect(backend).toContain("throw new HttpsError('already-exists',\"You’re already checked in for today")
  })
})
