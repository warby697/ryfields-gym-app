import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Two faults found on 2026-09-01, both from the same day and the same member.
// Sue Patrick joined, paid £5 for a single class pass, and was then refused at
// the booking screen because she had no membership. Paul added her by hand to a
// class the following day, and she was immediately recorded as having attended
// it, and as having been in the gym, a day early.
const classes=readFileSync('functions/src/callable/classes.ts','utf8')
const ui=readFileSync('src/features/classes/ClassesPage.tsx','utf8')

describe('class booking rules',()=>{
  it('lets a class pass book a class without a membership',()=>{
    // The old gate threw unless the member was active or payment_failed, which
    // meant we could sell somebody a pass and then refuse to let them spend it.
    expect(classes).not.toContain("throw new HttpsError('failed-precondition','An active membership is required.')")
    expect(classes).toContain('const hasPass=Number(member.get(\'classCredits\')||0)>0')
    expect(classes).toContain('if(!liveMembership&&!hasPass)')
  })

  it('still charges the pass when one is used',()=>{
    expect(classes).toContain('classCredits:credits-1')
  })

  it('only marks attendance when the class is actually running',()=>{
    // Staff use the same control to book someone in for later in the week, so
    // the attendance, the register status and the gym visit all hang on timing.
    expect(classes).toContain('const attendingNow=!!startMs&&Date.now()>=startMs-45*60_000&&Date.now()<=startMs+3*3_600_000')
    expect(classes).toContain("status:attendingNow?'attended':'confirmed'")
    expect(classes).toContain('if(attendingNow)transaction.set(attendanceRef')
    expect(classes).toContain('if(attendingNow&&visits.empty)')
  })

  it('tells staff which of the two things it did',()=>{
    expect(classes).toContain('markedAttended:attendingNow')
    expect(ui).toContain("result.markedAttended===false?'booked in':'added and marked present'")
  })
})
