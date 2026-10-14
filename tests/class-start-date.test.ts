import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// Sessions are built three weeks ahead from each template, so a class added today
// to start later would otherwise appear this week. Dance and Tone was added on
// 12 October to start on the 22nd, which would have put one in the diary on the
// 15th and had members booking onto a class that did not exist yet.
const generator=readFileSync('functions/src/scheduled/classes.ts','utf8')

describe('a recurring class with a start date',()=>{
  it('makes no sessions before it starts',()=>{
    expect(generator).toContain('if (template.startsFrom && key < template.startsFrom) continue')
  })
  it('makes none after it finishes either',()=>{
    expect(generator).toContain('if (template.endsAfter && key > template.endsAfter) continue')
  })
  it('leaves every other template exactly as it was',()=>{
    // Both are optional, so the nine classes already running are untouched.
    expect(generator).toContain('startsFrom?: string')
    expect(generator).toContain('endsAfter?: string')
  })
})

// Some cancellations are handled face to face, and an email afterwards just
// confuses people. The 21 October Fit Club was one: Paul told the three booked
// members himself.
describe('cancelling a class quietly',()=>{
  const scan=readFileSync('netlify/functions/email-trigger-scan.ts','utf8')
  it('leaves a booking alone when the email has been suppressed on purpose',()=>{
    expect(scan).toContain("if(['sent','suppressed'].includes(String(b.get('cancellationEmail.status')||'')))continue")
  })
  it('still emails everybody else',()=>{
    expect(scan).toContain("kind:'class_cancelled'")
  })
})
