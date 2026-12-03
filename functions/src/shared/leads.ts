import { randomBytes } from 'node:crypto'
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore'
import { FOLLOW_UP_STEPS } from './leadMessages.js'

// Sales leads: people who asked about joining (Facebook/Instagram lead forms,
// or typed in by staff) and are not members yet.

export const LEAD_STATUSES = ['new', 'contacted', 'booked', 'trial', 'joined', 'lost'] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]

// A UK mobile in the form WhatsApp wants (44 then nine digits), or null for anything else.
export function ukMobile(raw: unknown): string | null {
  const digits = String(raw || '').replace(/[^\d+]/g, '')
  if (!digits) return null
  const national = digits.startsWith('+44') ? digits.slice(3)
    : digits.startsWith('0044') ? digits.slice(4)
    : digits.startsWith('44') && digits.length >= 12 ? digits.slice(2)
    : digits.startsWith('0') ? digits.slice(1)
    : digits.replace('+', '')
  return /^7\d{9}$/.test(national) ? `44${national}` : null
}

const titleCase = (value: string) => value.trim().toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, gap: string, letter: string) => gap + letter.toUpperCase())

// How keen someone says they are, from the form question "How keen are you to get started?".
// The three answers we suggest are matched by their wording; anything unrecognised is left blank.
export type Keenness = 'hot' | 'warm' | 'cold' | ''
export const KEEN_QUESTION = /keen|how_soon|ready_to_start|get_started/
export const TIME_QUESTION = /best_time|time_to_call|call_you|when.*call/
export function keenFromAnswer(answer: string): Keenness {
  const text = answer.toLowerCase().replace(/_/g, ' ')
  if (/right now|this week|very keen|right away|straight away|asap|as soon as|today/.test(text)) return 'hot'
  if (/new year|january|month|soon|fairly|quite|few weeks/.test(text)) return 'warm'
  if (/look|browsing|not sure|maybe|just|curious|thinking/.test(text)) return 'cold'
  return ''
}

// "Where do you live?" Near enough to come three times a week is what matters.
export const AREA_QUESTION = /where_do_you_live|which_area|your_area|how_far|distance|live_near/
export function nearbyFromAnswer(answer: string): boolean | null {
  const text = answer.toLowerCase().replace(/_/g, ' ')
  if (/further|outside|over \d|more than|far|not local/.test(text)) return false
  if (/orford|ryfields|wa2|walk|under|within|nearby|close|local|warrington/.test(text)) return true
  return null
}

// Meta sends answers as [{name, values}]. Names are the field keys on the form,
// so be forgiving: the standard ones first, then anything else is "the goal".
export function parseMetaFields(fieldData: Array<{ name?: string; values?: string[] }>) {
  const answers = new Map<string, string>()
  for (const field of fieldData || []) {
    const value = String(field.values?.[0] ?? '').trim()
    if (field.name && value) answers.set(field.name.toLowerCase(), value)
  }
  let firstName = answers.get('first_name') || '', lastName = answers.get('last_name') || ''
  const full = answers.get('full_name') || ''
  if (!firstName && full) { const [head, ...rest] = full.split(/\s+/); firstName = head || ''; lastName = lastName || rest.join(' ') }
  const keenKey = [...answers.keys()].find(key => KEEN_QUESTION.test(key)), timeKey = [...answers.keys()].find(key => TIME_QUESTION.test(key))
  const areaKey = [...answers.keys()].find(key => AREA_QUESTION.test(key))
  const known = new Set(['first_name', 'last_name', 'full_name', 'email', 'phone_number', 'phone', 'city', 'zip_code', 'post_code', keenKey, timeKey, areaKey])
  const area = areaKey ? (answers.get(areaKey) || '').replace(/_/g, ' ') : ''
  const goal = [...answers.entries()].filter(([key]) => !known.has(key)).map(([, value]) => value.replace(/_/g, ' ')).join(', ')
  return {
    keenness: keenKey ? keenFromAnswer(answers.get(keenKey) || '') : '' as Keenness,
    bestTime: timeKey ? (answers.get(timeKey) || '').replace(/_/g, ' ') : '',
    area, nearby: area ? nearbyFromAnswer(area) : null,
    firstName: titleCase(firstName), lastName: titleCase(lastName),
    email: (answers.get('email') || '').toLowerCase(),
    phone: answers.get('phone_number') || answers.get('phone') || '',
    goal,
  }
}

export type NewLead = {
  firstName: string; lastName?: string; email?: string; phone?: string; goal?: string
  source: 'meta' | 'manual' | 'website'; campaign?: string; adName?: string; formName?: string
  metaLeadId?: string; createdBy?: string
  keenness?: Keenness; bestTime?: string; area?: string; nearby?: boolean | null
  // For leads brought in from a file: when they really enquired. A lead imported
  // without a date is never sent automatic messages, so an old backlog cannot be mailed in one go.
  imported?: boolean; createdAtMs?: number | null
}

// Saves a lead once. The same Meta lead arriving twice, or the same person
// filling the form again within a month, is added to the existing record.
export async function saveLead(db: Firestore, input: NewLead): Promise<{ id: string; duplicate: boolean }> {
  const whatsapp = ukMobile(input.phone), email = String(input.email || '').trim().toLowerCase()
  const leads = db.collection('leads')
  if (input.metaLeadId) {
    const same = await leads.doc(`meta_${input.metaLeadId}`).get()
    if (same.exists) return { id: same.id, duplicate: true }
  }
  const recent = Date.now() - 30 * 86400000
  const lookups = await Promise.all([
    whatsapp ? leads.where('whatsapp', '==', whatsapp).get() : null,
    email ? leads.where('email', '==', email).get() : null,
    email ? db.collection('members').where('email', '==', email).limit(1).get() : null,
  ])
  const existing = [...(lookups[0]?.docs || []), ...(lookups[1]?.docs || [])].find(doc => (doc.get('createdAt')?.toMillis?.() || 0) > recent)
  if (existing) {
    await existing.ref.update({ repeatEnquiries: FieldValue.increment(1), lastEnquiryAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
    return { id: existing.id, duplicate: true }
  }
  const member = lookups[2]?.docs[0]
  const doc = {
    firstName: input.firstName.trim(), lastName: String(input.lastName || '').trim(), email, phone: String(input.phone || '').trim(), whatsapp,
    goal: String(input.goal || '').trim(), keenness: input.keenness || '', bestTime: String(input.bestTime || '').trim(), area: String(input.area || '').trim(), nearby: input.nearby ?? null, source: input.source, campaign: input.campaign || '', adName: input.adName || '', formName: input.formName || '',
    status: 'new' as LeadStatus, notes: [] as unknown[], optedOut: false, repeatEnquiries: 0,
    alreadyMemberId: member?.id || null, createdBy: input.createdBy || null,
    unsubscribeToken: randomBytes(16).toString('hex'),
    // On the call list straight away, unless it is an old imported lead (only recent ones are worth chasing).
    nextCallAt: input.imported ? (input.createdAtMs && Date.now() - input.createdAtMs < 7 * 86400000 ? Timestamp.fromMillis(input.createdAtMs) : null) : Timestamp.now(), callAttempts: 0, followUpStep: input.imported && !input.createdAtMs ? FOLLOW_UP_STEPS : 0, followUpFailures: 0,
    createdAt: input.createdAtMs ? Timestamp.fromMillis(input.createdAtMs) : FieldValue.serverTimestamp(), lastEnquiryAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  }
  const ref = input.metaLeadId ? leads.doc(`meta_${input.metaLeadId}`) : leads.doc()
  await ref.create(doc)
  return { id: ref.id, duplicate: false }
}

// What a lead has become, judged from the member record they created. Registering
// alone is not enough to count: someone who signs up and never starts the free week
// or pays is still just a lead. Paying (or being an active member) is "joined".
export function leadStatusFromMember(member: { membershipStatus?: unknown; cardFirstMonthPaidAt?: unknown; trialStartedAt?: unknown }): 'joined' | 'trial' | null {
  if (['active', 'payment_failed'].includes(String(member.membershipStatus || '')) || member.cardFirstMonthPaidAt) return 'joined'
  if (member.trialStartedAt) return 'trial'
  return null
}

// A lead who then registers with the same email has moved on: onto the free week,
// or all the way to paying. Update them and link the member. The automatic emails
// only run while a lead is "new", so they stop at the same moment. Only members
// created after the lead count, so an old member who happened to enquire is not
// mistaken for a new join.
export async function syncJoinedLeads(db: Firestore): Promise<number> {
  const open = await db.collection('leads').where('status', 'in', ['new', 'contacted', 'booked', 'trial']).get()
  const byEmail = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>()
  for (const lead of open.docs) {
    const email = String(lead.get('email') || '')
    if (email) byEmail.set(email, [...(byEmail.get(email) || []), lead])
  }
  const emails = [...byEmail.keys()]
  let changed = 0
  for (let i = 0; i < emails.length; i += 30) {
    const members = await db.collection('members').where('email', 'in', emails.slice(i, i + 30)).get()
    for (const member of members.docs) {
      const madeAt = member.get('createdAt')?.toMillis?.() || 0
      const next = leadStatusFromMember(member.data())
      if (!next) continue
      for (const lead of byEmail.get(String(member.get('email') || '').toLowerCase()) || []) {
        if (lead.get('status') === next || lead.get('status') === 'joined' || madeAt < (lead.get('createdAt')?.toMillis?.() || Infinity)) continue
        await lead.ref.update({
          status: next, joinedMemberId: member.id, joinedMemberNumber: member.get('memberNumber') || null, updatedAt: FieldValue.serverTimestamp(),
          // On the free week, call two days before it ends. Once they have paid, there is nobody left to call.
          ...(next === 'joined' ? { joinedAt: FieldValue.serverTimestamp(), nextCallAt: null } : { trialStartedAt: FieldValue.serverTimestamp(), trialEndsAt: member.get('trialEndsAt') || null, nextCallAt: Timestamp.fromMillis(Math.max(Date.now(), (member.get('trialEndsAt')?.toMillis?.() || Date.now()) - 2 * 86400000)) }),
        })
        changed++
      }
    }
  }
  return changed
}
