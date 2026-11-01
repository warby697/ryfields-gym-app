import { timingSafeEqual } from 'node:crypto'
import type { Firestore } from 'firebase-admin/firestore'

// The free week is for people who come to us through the ads (or whom staff choose
// to offer it to), not for everyone who happens to sign up. A new account qualifies
// if it matches a lead: either they followed the personal link we sent them, or the
// email they signed up with is the one they gave on the form.

export type TrialEligibility = { trialEligible: true; trialLeadId: string } | Record<string, never>

export async function leadTrialEligibility(db: Firestore, email: string, leadRef?: string | null): Promise<TrialEligibility> {
  if (leadRef) {
    const [id, token] = leadRef.split('.')
    if (id && token) {
      const lead = await db.collection('leads').doc(id).get()
      const stored = String(lead.get('unsubscribeToken') || '')
      const a = Buffer.from(stored), b = Buffer.from(token)
      if (lead.exists && stored && a.length === b.length && timingSafeEqual(a, b)) return { trialEligible: true, trialLeadId: lead.id }
    }
  }
  const clean = email.trim().toLowerCase()
  if (clean) {
    const byEmail = await db.collection('leads').where('email', '==', clean).limit(1).get()
    if (!byEmail.empty) return { trialEligible: true, trialLeadId: byEmail.docs[0]!.id }
  }
  return {}
}

export const leadJoinRef = (id: string, token: unknown) => `${id}.${String(token || '')}`
