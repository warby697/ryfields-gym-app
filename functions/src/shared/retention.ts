// Keeping members coming in: who gets which email today. Kept free of the
// database so it can be tested.
//
// What we know (October 2026): the members who cancel are the ones who stop
// coming, or never started. Emailing people who have never been in made some of
// them cancel, so those are left to Paul's personal chase list. These emails are
// for people who HAVE been coming:
//
//  - Gone quiet: was coming in, nothing for 14 days. One friendly check-in per quiet spell.
//  - Milestones: 10, 25, 50, 100, 200 visits. A pat on the back the day after.
//  - One month in: joined about a month ago and has been in. Asks how it is going.
//
// The first-fortnight "not been in yet" emails already run from the five-minute scan.

import type { TransactionalEmailKind } from './emailOutbox.js'

const DAY = 86400000
export const MILESTONES = [10, 25, 50, 100, 200, 300, 500]
export const QUIET_AFTER_DAYS = 14
// Past this, a quiet member is a personal job for Paul, not another email.
export const QUIET_GIVE_UP_DAYS = 45

export type RetentionMember = { id: string; createdAt: number; optedOutOfNudges: boolean; skip: boolean }
export type RetentionAction = { memberId: string; kind: TransactionalEmailKind; key: string; variables: Record<string, string | number> }

export function retentionActions(members: RetentionMember[], visitsByMember: Map<string, number[]>, now: number): RetentionAction[] {
  const out: RetentionAction[] = []
  for (const m of members) {
    if (m.optedOutOfNudges || m.skip) continue
    const visits = [...(visitsByMember.get(m.id) || [])].sort((a, b) => a - b)
    if (!visits.length) continue
    const last = visits[visits.length - 1]!
    const quietDays = Math.floor((now - last) / DAY)

    // Once per quiet spell: the key is the last visit, so coming back and going quiet again gets a fresh one.
    if (quietDays >= QUIET_AFTER_DAYS && quietDays < QUIET_GIVE_UP_DAYS && visits.length >= 2)
      out.push({ memberId: m.id, kind: 'gone_quiet', key: `gone-quiet-${m.id}-${last}`, variables: { days: quietDays } })

    // A milestone reached in the last day.
    const recent = visits.filter(at => at > now - DAY).length
    for (const n of MILESTONES) if (visits.length >= n && visits.length - recent < n)
      out.push({ memberId: m.id, kind: 'visit_milestone', key: `milestone-${m.id}-${n}`, variables: { visits: n } })

    // One month in.
    const age = Math.floor((now - m.createdAt) / DAY)
    if (m.createdAt && age >= 28 && age <= 35 && quietDays < QUIET_AFTER_DAYS)
      out.push({ memberId: m.id, kind: 'month_one_checkin', key: `month-one-${m.id}`, variables: {} })
  }
  return out
}
