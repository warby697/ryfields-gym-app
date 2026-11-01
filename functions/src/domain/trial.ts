// The free week. A new member can try the gym for seven days without paying: no
// card, no Direct Debit. It is a window on the member record (trialStartedAt and
// trialEndsAt) rather than a membership status, so nothing that counts active or
// failing members, or takes payment, needs to know about it.

export const TRIAL_DAYS = 7
export const TRIAL_CLASS_CREDITS = 1

type Millis = { toMillis(): number } | null | undefined
export type TrialMember = {
  membershipStatus?: unknown
  trialStartedAt?: unknown
  trialEndsAt?: Millis
  trialEligible?: unknown
}

// Only for a brand new account. Someone who has held a membership, even one they
// cancelled, is not a new joiner, and pending payment means they have already chosen
// to pay.
const CAN_TRY = ['', 'none']

export function trialState(member: TrialMember, now: number): 'none' | 'active' | 'ended' {
  const ends = member.trialEndsAt?.toMillis?.()
  if (!member.trialStartedAt || typeof ends !== 'number') return 'none'
  return ends > now ? 'active' : 'ended'
}

export function canStartTrial(member: TrialMember): { ok: true } | { ok: false; reason: string } {
  if (member.trialStartedAt) return { ok: false, reason: 'You have already had your free week.' }
  if (member.trialEligible !== true) return { ok: false, reason: 'The free week is for people who come to us through our adverts, or when we offer it to you. Give Paul or Becky a shout and we will see what we can do.' }
  if (!CAN_TRY.includes(String(member.membershipStatus || ''))) return { ok: false, reason: 'You already have a membership, so there is no need for a free week.' }
  return { ok: true }
}

export const trialEndsAtFrom = (start: number) => start + TRIAL_DAYS * 86400000
