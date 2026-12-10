import { createHmac, timingSafeEqual } from 'node:crypto'
import { linkMemberToCustomer, matchMemberForCustomer, type GcCustomer } from '../../functions/lib/shared/gcMatch.js'
import { queueEmail } from '../../functions/lib/shared/emailOutbox.js'

const stripeCall = async (path: string, form?: Record<string, string>) => {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim()
  if (!key) return null
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  })
  return res.ok ? await res.json() as Record<string, any> : null
}
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore'

// Self-contained admin init (same pattern as functions/index.ts) so this webhook
// runs independently of the callable dispatcher.
if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

type GcEvent = { id: string; created_at?: string; resource_type: string; action: string; links: Record<string, string> }

async function goCardlessGet<T = Record<string, unknown>>(path: string): Promise<T | null> {
  const token = process.env.GOCARDLESS_ACCESS_TOKEN
  if (!token) return null
  const environment=token.trim().startsWith('live_')?'live':token.trim().startsWith('sandbox_')?'sandbox':String(process.env.GOCARDLESS_ENVIRONMENT||'live').trim().toLowerCase()
  const base = environment === 'live' ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' } })
  if (!res.ok) return null
  const json = await res.json() as Record<string, T>
  const key = Object.keys(json).find(k => k !== 'meta')
  return key ? json[key] : null
}

async function goCardlessPost<T = any>(path: string, body: unknown, idempotencyKey: string): Promise<T | null> {
  const token = process.env.GOCARDLESS_ACCESS_TOKEN
  if (!token) return null
  const environment=token.trim().startsWith('live_')?'live':token.trim().startsWith('sandbox_')?'sandbox':String(process.env.GOCARDLESS_ENVIRONMENT||'live').trim().toLowerCase()
  const base = environment === 'live' ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'
  const res = await fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(body) })
  if (!res.ok) return null
  const json = await res.json() as Record<string, T>
  const key = Object.keys(json).find(k => k !== 'meta')
  return key ? json[key] : null
}

// A member finished the hosted Direct Debit flow: link them, activate access, create the subscription.
async function handleBillingRequest(db: Firestore, event: GcEvent): Promise<{ memberId: string | null; matched: boolean }> {
  const br = event.links.billing_request ? await goCardlessGet<any>(`/billing_requests/${event.links.billing_request}`) : null
  const memberId = br?.metadata?.member_id as string | undefined
  const customerId = br?.links?.customer as string | undefined
  const mandateId = br?.mandate_request?.links?.mandate as string | undefined
  const typeId = br?.metadata?.membership_type_id as string | undefined
  if (!memberId) return { memberId: null, matched: false }
  const mref = db.collection('members').doc(memberId)
  const msnap = await mref.get()
  if (!msnap.exists) return { memberId, matched: false }
  const cur = String(msnap.get('membershipStatus') || '')
  const updates: Record<string, unknown> = { gocardlessCustomerId: customerId || msnap.get('gocardlessCustomerId') || null, gocardlessMandateId: mandateId || null, paymentProvider: 'gocardless', updatedAt: FieldValue.serverTimestamp() }
  if (cur !== 'active') updates.membershipStatus = 'active'
  await mref.update(updates)
  if (cur !== 'active') await mref.collection('statusHistory').add({ from: cur, to: 'active', reason: 'Direct Debit set up', source: 'gocardless_webhook', effectiveAt: FieldValue.serverTimestamp() })
  let stillRunning = false
  const existingSub = String(msnap.get('gocardlessSubscriptionId') || '')
  if (existingSub) {
    const current = await goCardlessGet<any>(`/subscriptions/${existingSub}`).catch(() => null)
    stillRunning = !!current && !['cancelled', 'finished'].includes(String(current.status))
  }
  if (mandateId && typeId && !stillRunning) {
    const type = await db.collection('membershipTypes').doc(typeId).get()
    if (type.exists) {
      // If they joined by card, the Direct Debit takes over the day the month they
      // have already paid for runs out. Card stops, Direct Debit starts, same date.
      let startDate: string | null = null
      const cardSubscription = String(msnap.get('stripeSubscriptionId') || '')
      if (cardSubscription && msnap.get('needsDirectDebit') === true) {
        const card = await stripeCall(`/subscriptions/${cardSubscription}`)
        if (card?.current_period_end) startDate = new Date(Number(card.current_period_end) * 1000).toISOString().slice(0, 10)
      }
      // Signed up in person with a later first payment: no card, and nothing is taken before that date.
      const scheduledStart = String(msnap.get('scheduledDirectDebitStart') || '')
      if (!startDate && scheduledStart && scheduledStart > new Date().toISOString().slice(0, 10)) startDate = scheduledStart
      // A member keeps the price they joined on, even after the plan price goes up.
      const amount = typeof msnap.get('priceMinor') === 'number' && msnap.get('priceMinor') > 0 ? msnap.get('priceMinor') : type.get('priceMinor')
      const create = (on: string | null) => goCardlessPost<any>('/subscriptions', { subscriptions: { amount, currency: 'GBP', name: type.get('name'), interval_unit: String(type.get('billingInterval') || 'monthly') === 'annual' ? 'yearly' : 'monthly', interval: 1, retry_if_possible: true, ...(on ? { start_date: on } : {}), metadata: { member_id: memberId }, links: { mandate: mandateId } } }, `${mandateId}-sub-v1${on ? '' : '-asap'}`)
      // A brand new Direct Debit cannot collect for several working days, so somebody
      // who leaves this until the end of their paid month asks for a date GoCardless
      // will refuse. Take its earliest date instead: a couple of free days is far
      // better than no Direct Debit at all.
      let sub: any = null, startsOn = startDate
      try { sub = await create(startDate) }
      catch (error) {
        if (!startDate) throw error
        startsOn = null
        sub = await create(null)
      }
      if (sub?.id) {
        await mref.update({ gocardlessSubscriptionId: sub.id, needsDirectDebit: false, ...(scheduledStart ? { scheduledDirectDebitStart: null } : {}), ...(startsOn ? { directDebitStartsOn: startsOn, cardCoverUntil: startsOn } : {}) })
        // The card is stopped last, and only now: if the Direct Debit had not been
        // created, cancelling it first would leave them with no way of paying at all.
        if (cardSubscription && msnap.get('needsDirectDebit') === true)
          await stripeCall(`/subscriptions/${cardSubscription}`, { cancel_at_period_end: 'true' })
        await db.collection('subscriptions').doc(sub.id).set({ provider: 'gocardless', providerSubscriptionId: sub.id, memberId, mandateId, membershipTypeId: typeId, status: sub.status || 'pending', amountMinor: amount, currency: 'GBP', interval: 'monthly', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true })
      }
    }
  }
  return { memberId, matched: true }
}

// Resolve the GoCardless customer id (and mandate id + payment amount) behind an event.
async function resolve(event: GcEvent) {
  let customerId: string | undefined, mandateId: string | undefined, amountMinor: number | undefined
  if (event.resource_type === 'payments' && event.links.payment) {
    const p = await goCardlessGet<{ amount?: number; links?: { mandate?: string } }>(`/payments/${event.links.payment}`)
    amountMinor = p?.amount; mandateId = p?.links?.mandate
  } else if (event.resource_type === 'mandates') {
    mandateId = event.links.mandate
  } else if (event.resource_type === 'subscriptions' && event.links.subscription) {
    const s = await goCardlessGet<{ links?: { mandate?: string } }>(`/subscriptions/${event.links.subscription}`)
    mandateId = s?.links?.mandate
  }
  if (mandateId) {
    const m = await goCardlessGet<{ links?: { customer?: string } }>(`/mandates/${mandateId}`)
    customerId = m?.links?.customer
  }
  return { customerId, mandateId, amountMinor }
}

async function processEvent(db: Firestore, event: GcEvent) {
  const eventRef = db.collection('paymentEvents').doc(event.id)
  if ((await eventRef.get()).get('processingStatus')==='processed') return

  // New-joiner Direct Debit set-up completes here.
  if (event.resource_type === 'billing_requests') {
    let res = { memberId: null as string | null, matched: false }
    if (event.action === 'fulfilled') res = await handleBillingRequest(db, event)
    await eventRef.set({ provider: 'gocardless', resourceType: 'billing_requests', action: event.action, memberId: res.memberId, matched: res.matched, processingStatus:'processed',receivedAt: FieldValue.serverTimestamp(),processedAt:FieldValue.serverTimestamp(), providerCreatedAt: event.created_at || null },{merge:true})
    return
  }

  const { customerId, mandateId, amountMinor } = await resolve(event).catch(() => ({ customerId: undefined, mandateId: undefined, amountMinor: undefined }))
  let member = null as FirebaseFirestore.QueryDocumentSnapshot | null
  if (customerId) {
    const q = await db.collection('members').where('gocardlessCustomerId', '==', customerId).limit(1).get()
    if (!q.empty) member = q.docs[0]
    // Not linked yet (members from the July import never were): ask GoCardless who this is and link them by email.
    let who: GcCustomer | null = null
    if (!member) {
      who = await goCardlessGet<GcCustomer>(`/customers/${customerId}`).catch(() => null)
      if (who) {
        const found = await matchMemberForCustomer(db, { ...who, id: customerId })
        if (found.member) { await linkMemberToCustomer(found.member, customerId, found.how || 'email'); member = found.member }
      }
    }
    // Even when nobody matches, keep who it was so the dropped payments can be tracked down later.
    if (!member && who) await eventRef.set({ customerEmail: who.email || null, customerName: `${who.given_name || ''} ${who.family_name || ''}`.trim() }, { merge: true })
  }

  await eventRef.set({ provider: 'gocardless', resourceType: event.resource_type, action: event.action, customerId: customerId || null, memberId: member?.id || null, matched: !!member,processingStatus:'processing', receivedAt: FieldValue.serverTimestamp(), providerCreatedAt: event.created_at || null },{merge:true})
  if (!member){await eventRef.set({processingStatus:'processed',processedAt:FieldValue.serverTimestamp()},{merge:true});return}

  const cur = String(member.get('membershipStatus') || '')
  const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() }
  if (mandateId) updates.gocardlessMandateId = mandateId
  let to: string | null = null, reason = ''
  if (event.resource_type === 'payments') {
    if ((event.action === 'failed' || event.action === 'charged_back') && cur !== 'cancelled') {
      to = 'payment_failed'; reason = `GoCardless payment ${event.action}`
      const run = Number(member.get('failedPaymentRun') || 0) + 1
      updates.failedPaymentRun = run
      updates.lastFailedPaymentAt = FieldValue.serverTimestamp()
      // Tell Paul once, on the third, rather than on every bounce.
      if (run >= 3) {
        updates.needsReview = true
        updates.reviewReason = `${run} payments in a row have bounced`
        const staffTo = process.env.ADMIN_EMAIL || ''
        if (staffTo) await queueEmail(db, `bounced-3-${member.id}-${run}`, {
          kind: 'urgent_notice', to: staffTo, firstName: 'Paul', signoff: 'Ryfields Gym app',
          variables: { subject: `${member.get('firstName') || ''} ${member.get('lastName') || ''} has had ${run} payments bounce`,
            message: `${member.get('firstName') || ''} ${member.get('lastName') || ''} (${member.get('memberNumber') || 'no number'}) has now had ${run} payments bounce in a row.\n\nThe last one was ${amountMinor ? `£${(amountMinor / 100).toFixed(2)}` : 'an unknown amount'}. Automatic retries are not getting through, so this one probably needs a conversation.\n\nTheir email: ${member.get('email') || 'none on record'}\nTheir phone: ${member.get('phone') || 'none on record'}` } })
      }
    }
    else if ((event.action === 'confirmed' || event.action === 'paid_out') && ['pending_payment', 'payment_failed', 'suspended'].includes(cur)) { to = 'active'; reason = 'GoCardless payment confirmed' }
    // Any payment getting through clears the run, however it was collected.
    if (event.action === 'confirmed' || event.action === 'paid_out') updates.failedPaymentRun = 0
    // log the payment itself into the shared payments collection
    // The date the money is taken is on the payment itself, not on the event, so look it up once and keep it.
    const chargeDate = event.links.payment ? String((await goCardlessGet<{ charge_date?: string }>(`/payments/${event.links.payment}`).catch(() => null))?.charge_date || '') : ''
    if (event.links.payment) await db.collection('payments').doc(event.links.payment).set({ ...(chargeDate ? { chargeDate } : {}), provider: 'gocardless', providerPaymentId: event.links.payment, memberId: member.id, memberName: `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim(), amountMinor: amountMinor ?? null, currency: 'GBP', status: event.action, method: 'gocardless', providerCreatedAt: event.created_at || null, updatedAt: FieldValue.serverTimestamp() }, { merge: true })
  } else if (event.resource_type === 'mandates') {
    if (['cancelled', 'expired'].includes(event.action) && cur !== 'cancelled') {
      const paidUpTo = String(member.get('paidUpTo') || '')
      const prepaid = paidUpTo && paidUpTo >= new Date().toISOString().slice(0, 10)
      if (prepaid) {
        updates.needsReview = true
        updates.reviewReason = `Direct Debit ${event.action}, but they are paid up to ${paidUpTo}. Membership left alone. They will need a new Direct Debit before then.`
      } else {
        to = 'cancelled'
        reason = `GoCardless mandate ${event.action}`
        updates.needsReview = true
      }
    }
    else if (event.action === 'failed' && cur !== 'cancelled') { to = 'payment_failed'; reason = 'GoCardless mandate failed'; updates.needsReview = true; updates.reviewReason = 'Direct Debit instruction failed and needs setting up again' }
  } else if (event.resource_type === 'subscriptions') {
    const eventSubscriptionId=String(event.links.subscription||''),currentSubscriptionId=String(member.get('gocardlessSubscriptionId')||'')
    if (['cancelled', 'finished'].includes(event.action) && eventSubscriptionId===currentSubscriptionId && cur !== 'cancelled') { to = 'cancelled'; reason = `GoCardless subscription ${event.action}`; updates.needsReview = true }
  }
  if (to) updates.membershipStatus = to
  await member.ref.update(updates)
  if (to) await member.ref.collection('statusHistory').add({ from: cur, to, reason, source: 'gocardless_webhook', effectiveAt: FieldValue.serverTimestamp() })
  await eventRef.set({processingStatus:'processed',processedAt:FieldValue.serverTimestamp()},{merge:true})
}

export default async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const secret = process.env.GOCARDLESS_WEBHOOK_SECRET
  if (!secret) return new Response('Webhook not configured', { status: 503 })
  const raw = await req.text()
  const received = req.headers.get('webhook-signature') || ''
  const expected = createHmac('sha256', secret).update(raw).digest('hex')
  const a = Buffer.from(expected), b = Buffer.from(received)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return new Response('Invalid signature', { status: 498 })
  let events: GcEvent[]
  try { events = (JSON.parse(raw) as { events?: GcEvent[] }).events || [] } catch { return new Response('Bad payload', { status: 400 }) }
  const db = getFirestore()
  let failed=false
  for (const event of events) { try { await processEvent(db, event) } catch (e) { failed=true;console.error('gocardless event failed', event.id, e) } }
  return failed?new Response('Event processing failed',{status:500}):new Response(null, { status: 204 })
}
