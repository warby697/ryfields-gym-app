import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import {
  JoinError, bookVisit, completeJoin, depositOfferLive, fetchStripeSession, joinStatus,
  leadFromRef, loadOffer, memberCount, notForMe, publicPlans, requestContact, setPasswordLink, startJoin, visitSlotsWithSpace,
} from '../../functions/lib/shared/publicJoin.js'
import { formatDate } from '../../functions/lib/shared/joinOffer.js'
import { loadPrices } from '../../functions/lib/shared/pricing.js'
import { familyPasswordLink } from '../../functions/lib/shared/familyAdd.js'
import { DropInError, completeDropIn, dropInStatus, fetchCheckout, startDropIn } from '../../functions/lib/shared/dropIn.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// The public join page's back end. No login: anyone can read the prices and the
// member count, book a look round, or start a membership with a card payment.
//
//   GET  ?action=info[&r=<lead ref>]      prices, hours, counter, look-round times
//   GET  ?action=password&jr=&t=           after joining: straight to "choose a password" for the app
//   POST ?action=join     {plan,ref}       opens the Stripe card payment on the page
//   POST ?action=confirm  {jr,t,session}   after paying: make the member (the webhook does it too)
//   POST ?action=status   {jr,t}           where a joiner has got to
//   POST ?action=visit                     book a look round
//   POST ?action=callback|waitlist         "ring me" / waiting list when full
//   POST ?action=notforme {ref}            stop all chasing
//   POST ?action=dropin {sessionId,firstName,lastName}   £5 drop-in class payment
//   POST ?action=dropinConfirm {d,t,session}            after paying: book them on

const json = (body: unknown, status = 200, cache = 'no-store') => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache } })
const base = () => (process.env.CONTEXT === 'dev' ? 'http://localhost:8888' : process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')

export default async (req: Request) => {
  const url = new URL(req.url), action = url.searchParams.get('action') || ''
  const db = getFirestore(), now = Date.now()
  try {
    // "Set your password": a link on the thank-you page and in the welcome email.
    if (req.method === 'GET' && action === 'password') {
      const jr = url.searchParams.get('jr') || '', fr = url.searchParams.get('fr') || '', t = url.searchParams.get('t') || ''
      const to = /^[A-Za-z0-9]{10,40}$/.test(jr) ? await setPasswordLink(db, jr, t, base())
        : /^[A-Za-z0-9]{10,40}$/.test(fr) ? await familyPasswordLink(db, fr, t, base()) : `${base()}/login`
      return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } })
    }
    // Every price in one small answer. The app and the website both read this, so a price is only ever changed in one place.
    if (req.method === 'GET' && action === 'prices') return json(await loadPrices(db), 200, 'public, max-age=60')
    if (req.method === 'GET' && action === 'info') {
      const offer = await loadOffer(db)
      const prices = await loadPrices(db)
      const [count, plans, slots, lead] = await Promise.all([memberCount(db), publicPlans(db, offer), visitSlotsWithSpace(db, offer, now), leadFromRef(db, url.searchParams.get('r'))])
      return json({
        prices, members: count, target: offer.target, left: Math.max(0, offer.target - count), full: count >= offer.target,
        offer: { live: depositOfferLive(offer, now), depositMinor: offer.depositMinor, firstPaymentDate: offer.firstPaymentDate, firstPaymentLabel: formatDate(offer.firstPaymentDate) },
        // Only the next two look rounds that still have room: less to think about.
        plans, slots: slots.filter(s => s.left > 0).slice(0, 2), stripeKey: process.env.STRIPE_PUBLISHABLE_KEY?.trim() || process.env.VITE_STRIPE_PUBLISHABLE_KEY?.trim() || null,
        lead: lead && lead.get('status') !== 'joined' ? { firstName: String(lead.get('firstName') || ''), lastName: String(lead.get('lastName') || ''), email: String(lead.get('email') || ''), phone: String(lead.get('phone') || '') } : null,
      }, 200, lead ? 'no-store' : 'public, max-age=20')
    }
    if (req.method !== 'POST') return json({ error: 'Not found.' }, 404)
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    // A hidden box people never see. Anything typed in it is a bot.
    if (body.website) return json({ ok: true })

    if (action === 'join') {
      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim()
      if (!stripeKey) return json({ error: 'Card payments are not switched on yet. Ring us on 07868 306736.' }, 503)
      const embedded = body.embedded === true && Boolean(process.env.STRIPE_PUBLISHABLE_KEY || process.env.VITE_STRIPE_PUBLISHABLE_KEY)
      return json(await startJoin(db, body, { base: base(), stripeKey, now, embedded }))
    }
    if (action === 'confirm') {
      const jr = String(body.jr || ''), t = String(body.t || '')
      if (!/^[A-Za-z0-9]{10,40}$/.test(jr)) return json({ error: 'That link is not complete.' }, 400)
      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim()
      if (!stripeKey) return json({ error: 'Card payments are not switched on.' }, 503)
      const status = await joinStatus(db, jr, t)
      if (!status.paid && !status.blocked) {
        const session = await fetchStripeSession(stripeKey, String(body.session || ''))
        if (!session) return json({ error: 'We could not check your payment. Refresh in a minute.' }, 409)
        await completeJoin(db, jr, session, { base: base(), stripeKey })
      }
      return json(await joinStatus(db, jr, t))
    }
    if (action === 'status') return json(await joinStatus(db, String(body.jr || ''), String(body.t || '')))
    if (action === 'visit') return json(await bookVisit(db, body, { now, base: base() }))
    // Drop-in classes from the website's classes page.
    if (action === 'dropin') {
      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim()
      if (!stripeKey) return json({ error: 'Card payments are not switched on yet. Ring us on 07868 306736.' }, 503)
      const embedded = body.embedded === true && Boolean(process.env.STRIPE_PUBLISHABLE_KEY || process.env.VITE_STRIPE_PUBLISHABLE_KEY)
      return json(await startDropIn(db, body, { base: base(), stripeKey, now, embedded }))
    }
    if (action === 'dropinConfirm') {
      const id = String(body.d || ''), t = String(body.t || '')
      if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return json({ error: 'That link is not complete.' }, 400)
      let status = await dropInStatus(db, id, t)
      const stripeKey = process.env.STRIPE_SECRET_KEY?.trim()
      if (status.status === 'checkout' && stripeKey) {
        const checkout = await fetchCheckout(stripeKey, String(body.session || ''))
        if (checkout) await completeDropIn(db, id, checkout as never, { base: base() }).catch(e => { if (!(e instanceof DropInError)) throw e })
        status = await dropInStatus(db, id, t)
      }
      return json(status)
    }
    if (action === 'callback' || action === 'waitlist') return json(await requestContact(db, body, action))
    if (action === 'notforme') return json(await notForMe(db, body.ref))
    return json({ error: 'Not found.' }, 404)
  } catch (error) {
    if (error instanceof JoinError || error instanceof DropInError) return json({ error: error.message }, error.status)
    console.error('join-api', action, error)
    return json({ error: 'Something went wrong. Please try again, or ring us on 07868 306736.' }, 500)
  }
}

export const config = { rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ['ip'] } }
