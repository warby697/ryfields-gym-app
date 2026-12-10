import { randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import { findBlock } from './blocked.js';
import { queueEmail } from './emailOutbox.js';
import { formatDate, formatLondon, joinOfferFrom, londonMoment, upcomingVisitSlots } from './joinOffer.js';
import { saveLead, ukMobile } from './leads.js';
import { ryfieldsResetLink } from './email.js';
import { sendMetaEvent } from './metaConversions.js';
import { titleCaseName } from './text.js';
// The public join page: one tap to join, a look round, or "not for me".
//
// Joining is a single Stripe payment on the page itself. Stripe takes the card,
// name, email and mobile. They pay the start fee today and the same card is
// billed for the membership from the first payment date. They are a member the
// moment it goes through: no app account, no forms, nothing else to do first.
// The app comes after (same email, it links itself), and switching to Direct
// Debit is optional later; the existing card-to-Direct-Debit handover stops
// the card on the day the Direct Debit takes over.
export class JoinError extends Error {
    status;
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}
const DAY = 86400000;
const ACTIVE = ['active', 'payment_failed'];
export async function loadOffer(db) {
    const snap = await db.collection('systemConfig').doc('joinOffer').get();
    return joinOfferFrom(snap.data());
}
// The start-fee offer runs until a few days before the first payment date.
export function depositOfferLive(offer, now) {
    return offer.open && new Date(`${offer.firstPaymentDate}T00:00:00Z`).getTime() - now > 3 * DAY;
}
// Paying members: the number on the counter.
export async function memberCount(db) {
    return (await db.collection('members').where('membershipStatus', 'in', ACTIVE).count().get()).data().count;
}
export async function publicPlans(db, offer) {
    const snaps = await Promise.all(offer.plans.map(id => db.collection('membershipTypes').doc(id).get()));
    return snaps.filter(s => s.exists && s.get('active') !== false && Number(s.get('priceMinor')) > 0)
        .map(s => ({ id: s.id, name: String(s.get('name') || s.id), priceMinor: Number(s.get('priceMinor')), interval: String(s.get('billingInterval') || 'monthly') === 'annual' ? 'annual' : 'monthly' }));
}
export async function visitSlotsWithSpace(db, offer, now) {
    const slots = upcomingVisitSlots(offer, now);
    if (!slots.length)
        return [];
    const booked = await db.collection('visitBookings').where('slotAt', '>=', Timestamp.fromMillis(slots[0])).get();
    const counts = new Map();
    for (const b of booked.docs)
        if (b.get('status') === 'booked')
            counts.set(b.get('slotAt').toMillis(), (counts.get(b.get('slotAt').toMillis()) || 0) + 1);
    return slots.map(at => ({ at, label: formatLondon(at), left: Math.max(0, offer.visitCapacity - (counts.get(at) || 0)) }));
}
// A personal link from our emails and texts: "<lead id>.<secret>".
export async function leadFromRef(db, ref) {
    const [id, token] = String(ref || '').split('.');
    if (!id || !token || id.includes('/'))
        return null;
    const lead = await db.collection('leads').doc(id).get();
    const stored = String(lead.get('unsubscribeToken') || '');
    const a = Buffer.from(stored), b = Buffer.from(token);
    return lead.exists && stored && a.length === b.length && timingSafeEqual(a, b) ? lead : null;
}
const sameToken = (stored, given) => {
    const a = Buffer.from(String(stored || '')), b = Buffer.from(String(given || ''));
    return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
};
const baseOf = (base) => base.replace(/\/$/, '');
const money = (minor) => `£${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`;
const alertTo = () => process.env.LEAD_ALERT_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || 'ryfieldsgym@gmail.com';
const metaLeadIdOf = (lead) => lead ? (lead.get('metaLeadId') || (lead.id.startsWith('meta_') ? lead.id.slice(5) : null)) : null;
async function stripe(key, path, form, method = form ? 'POST' : 'GET') {
    const res = await fetch(`https://api.stripe.com/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: form?.toString() });
    const json = await res.json();
    if (!res.ok) {
        console.error('Stripe', path, json.error?.message);
        throw new JoinError('The card payment would not open. Please try again in a minute.', 502);
    }
    return json;
}
// ---------- Joining ----------
export const joinSchema = z.object({ plan: z.string().min(1).max(40), ref: z.string().max(200).optional() });
// Opens the card payment for one plan. Everything else is asked by Stripe.
export async function startJoin(db, raw, deps) {
    const parsed = joinSchema.safeParse(raw);
    if (!parsed.success)
        throw new JoinError('Please choose a membership.');
    const offer = await loadOffer(db);
    const plan = offer.plans.includes(parsed.data.plan) ? (await publicPlans(db, offer)).find(p => p.id === parsed.data.plan) : undefined;
    if (!plan)
        throw new JoinError('That membership is not available just now.');
    // At capacity, joining locks. The page offers the waiting list instead.
    if (await memberCount(db) >= offer.target)
        throw new JoinError('Sorry, we are full. Join the waiting list and you will be first in when a place comes up.', 409);
    const lead = await leadFromRef(db, parsed.data.ref);
    const withOffer = depositOfferLive(offer, deps.now);
    const token = randomBytes(18).toString('hex');
    const ref = db.collection('joinRequests').doc();
    await ref.create({
        token, status: 'checkout', planId: plan.id, planName: plan.name, planPriceMinor: plan.priceMinor, planInterval: plan.interval,
        depositMinor: withOffer ? offer.depositMinor : null, firstPaymentDate: withOffer ? offer.firstPaymentDate : null, leadId: lead?.id || null,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    const base = baseOf(deps.base), back = `${base}/join/done/?jr=${ref.id}&t=${token}&session_id={CHECKOUT_SESSION_ID}`;
    const every = plan.interval === 'annual' ? 'year' : 'month';
    const form = new URLSearchParams({
        mode: 'subscription',
        ...(deps.embedded ? { ui_mode: 'embedded', return_url: back } : { success_url: back, cancel_url: `${base}/join/#choose` }),
        'phone_number_collection[enabled]': 'true',
        billing_address_collection: 'auto',
        ...(lead?.get('email') ? { customer_email: String(lead.get('email')) } : {}),
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'gbp',
        'line_items[0][price_data][unit_amount]': String(plan.priceMinor),
        'line_items[0][price_data][recurring][interval]': every,
        'line_items[0][price_data][product_data][name]': `Ryfields Gym: ${plan.name}`,
        'metadata[kind]': 'join_page', 'metadata[join_id]': ref.id,
        // On the subscription itself, so later card payments find this member. Deliberately not "join_page".
        'subscription_data[metadata][join_id]': ref.id,
        'subscription_data[description]': `${plan.name}, joined on the website`,
        'custom_text[submit][message]': `By joining you agree to our membership terms (app.ryfieldsgym.com/terms). No contract: cancel any time. Adults only; for under 18s ring 07868 306736.`,
    });
    if (withOffer) {
        // £5 today covers them until the first payment date, when the plan price starts on the same card.
        form.set('line_items[1][quantity]', '1');
        form.set('line_items[1][price_data][currency]', 'gbp');
        form.set('line_items[1][price_data][unit_amount]', String(offer.depositMinor));
        form.set('line_items[1][price_data][product_data][name]', `Start today: covers you until ${formatDate(offer.firstPaymentDate)}`);
        form.set('subscription_data[trial_end]', String(Math.floor(londonMoment(offer.firstPaymentDate, '09:00') / 1000)));
    }
    const session = await stripe(deps.stripeKey, '/checkout/sessions', form);
    await ref.update({ stripeSessionId: session.id, updatedAt: FieldValue.serverTimestamp() });
    return { clientSecret: session.client_secret || null, url: session.url || null, joinId: ref.id };
}
export async function fetchStripeSession(stripeKey, sessionId) {
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId))
        return null;
    return stripe(stripeKey, `/checkout/sessions/${encodeURIComponent(sessionId)}`).catch(() => null);
}
// Paid: make them a member. Runs from the page they land on after paying and from
// Stripe's webhook, whichever is first; the second does nothing.
export async function completeJoin(db, joinId, session, deps) {
    if (session.status !== 'complete' || !['paid', 'no_payment_required'].includes(String(session.payment_status)))
        throw new JoinError('Your payment has not gone through yet.', 402);
    const joinRef = db.collection('joinRequests').doc(joinId);
    const before = await joinRef.get();
    if (!before.exists)
        throw new JoinError('We could not find that sign-up.', 404);
    if (before.get('stripeSessionId') !== session.id)
        throw new JoinError('That payment does not match this sign-up.', 409);
    if (before.get('memberId') || before.get('status') === 'blocked')
        return { memberId: before.get('memberId') || null };
    if (before.get('status') === 'already_member')
        return { memberId: before.get('existingMemberId') || null };
    const j = before.data();
    const who = session.customer_details || {};
    const email = String(who.email || '').trim().toLowerCase(), phone = String(who.phone || '').trim();
    const [first = '', ...rest] = String(who.name || '').trim().replace(/^(mr|mrs|miss|ms|mx|dr)\.?\s+/i, '').split(/\s+/);
    const firstName = titleCaseName(first || 'Member'), lastName = titleCaseName(rest.join(' '));
    // Someone Paul has blocked: no membership, the card stops, and he is told so he can refund the start fee.
    const block = await findBlock(db, { firstName, lastName, email, phone });
    if (block) {
        if (deps.stripeKey && session.subscription)
            await stripe(deps.stripeKey, `/subscriptions/${session.subscription}`, undefined, 'DELETE').catch(() => null);
        await joinRef.update({ status: 'blocked', blockedPersonId: block.id, updatedAt: FieldValue.serverTimestamp() });
        await queueEmail(db, `join-blocked-${joinId}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
                subject: `${block.firstName} ${block.lastName} tried to join on the website`,
                message: `${block.firstName} ${block.lastName} is on the blocked list and has just paid ${money(Number(session.amount_total || 0))} on the join page (as ${who.name || 'unknown'}, ${email}).\n\nNo membership was made and the card subscription was stopped. Please refund the payment in Stripe.`,
            } });
        return { memberId: null };
    }
    // Already a member (Brian, 3 Dec 2026: his card failed, it then went through, and he
    // joined again on the website). No second membership: the new card payment is stopped,
    // what they paid today is recorded against their real membership, and Paul is told so
    // he can decide about a refund. Matched on email, or on mobile plus surname.
    const sameEmail = email ? await db.collection('members').where('email', '==', email).limit(10).get() : null;
    const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^44/, '0');
    const samePhone = digits(phone).length >= 10 ? (await db.collection('members').where('membershipStatus', 'in', [...ACTIVE, 'suspended']).get()).docs
        .filter(m => digits(m.get('phone')) === digits(phone) && String(m.get('lastName') || '').trim().toLowerCase() === lastName.toLowerCase()) : [];
    // Never match the record this same sign-up has just made: the landing page and the webhook can run at once,
    // and the slower one then cancelled the only card subscription (Adrian, 7 Dec 2026).
    const existing = [...(sameEmail?.docs || []), ...samePhone].find(m => [...ACTIVE, 'suspended'].includes(String(m.get('membershipStatus'))) && m.get('joinRequestId') !== joinId && !m.get('linkedAdultMemberId') && !m.get('duplicateOf'));
    if (existing) {
        if (deps.stripeKey && session.subscription)
            await stripe(deps.stripeKey, `/subscriptions/${session.subscription}`, undefined, 'DELETE').catch(() => null);
        const paid = Number(session.amount_total || 0), paymentId = String(session.invoice || session.id);
        await db.collection('payments').doc(paymentId).set({
            provider: 'stripe', providerPaymentId: paymentId, checkoutSessionId: session.id, memberId: existing.id, memberName: `${existing.get('firstName') || ''} ${existing.get('lastName') || ''}`.trim(),
            amountMinor: paid, currency: 'GBP', status: 'confirmed', method: 'stripe', purpose: 'join_page_already_member', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        await joinRef.update({ status: 'already_member', existingMemberId: existing.id, email, firstName, lastName, phone, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        await queueEmail(db, `join-already-member-${joinId}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
                subject: `${existing.get('firstName')} ${existing.get('lastName')} joined again, but is already a member`,
                message: `${existing.get('firstName')} ${existing.get('lastName')} (${existing.get('memberNumber')}) is already a member (${existing.get('membershipStatus')}), and has just paid ${money(paid)} on the website join page as ${who.name || 'unknown'}, ${email}.\n\nNo second membership was made and the new card subscription was stopped, so they will not be charged twice. The ${money(paid)} is recorded on their existing membership. Refund it in Stripe if you want to.\n\nPhone: ${phone || 'not given'}`,
            } });
        return { memberId: existing.id };
    }
    // Somebody who already has an account (made the app login, cancelled, or never finished) is picked up rather than made twice.
    const reuse = sameEmail?.docs.find(m => !ACTIVE.includes(String(m.get('membershipStatus'))) && !m.get('linkedAdultMemberId'));
    const counterRef = db.collection('counters').doc('members');
    const memberRef = reuse ? reuse.ref : db.collection('members').doc();
    const previous = reuse ? String(reuse.get('membershipStatus') || 'none') : 'none';
    let memberNumber = reuse ? String(reuse.get('memberNumber') || '') : '';
    const offerNote = j.firstPaymentDate ? `${money(Number(j.depositMinor))} today, card billed ${money(Number(j.planPriceMinor))} from ${formatDate(j.firstPaymentDate)}` : `${money(Number(j.planPriceMinor))} by card`;
    // A plan with a weekly class (Gym) hands the first one over at once: joining is when people are keenest to book.
    const weeklyClass = (await db.collection('membershipTypes').doc(String(j.planId)).get()).get('classAccessPolicy') === 'weekly_class';
    const created = await db.runTransaction(async (tx) => {
        const [fresh, counter] = await Promise.all([tx.get(joinRef), reuse ? Promise.resolve(null) : tx.get(counterRef)]);
        if (fresh.get('memberId'))
            return false;
        const common = {
            firstName, lastName, phone, ...(who.address?.postal_code ? { postcode: String(who.address.postal_code).toUpperCase() } : {}),
            membershipTypeId: j.planId, membershipTypeName: j.planName, membershipStatus: 'active', paymentProvider: 'stripe', priceMinor: Number(j.planPriceMinor) || null,
            stripeCustomerId: session.customer || null, stripeSubscriptionId: session.subscription || null,
            // The same fields the in-app card join sets, so the optional "switch to Direct Debit" nudge and handover work unchanged.
            cardFirstMonthPaidAt: FieldValue.serverTimestamp(), needsDirectDebit: true, ...(j.firstPaymentDate ? { cardCoverUntil: j.firstPaymentDate } : {}),
            joinRequestId: joinId, joinedOnlineAt: FieldValue.serverTimestamp(), termsAcceptedAt: FieldValue.serverTimestamp(),
            needsReview: true, reviewReason: `Joined on the website: ${offerNote}. Date of birth, next of kin and health questions still to collect.`, reviewRequestedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
        };
        if (reuse)
            tx.update(memberRef, { ...common, ...(weeklyClass && Number(reuse.get('classCredits') || 0) < 1 ? { classCredits: 1 } : {}) });
        else {
            const next = Number(counter.get('next') || 1000) + 1;
            memberNumber = `RYF-${next}`;
            tx.set(counterRef, { next }, { merge: true });
            tx.create(memberRef, {
                ...common, memberNumber, email, addressLine: '', source: 'join_page', classCredits: weeklyClass ? 1 : 0, staffChecked: false, marketingConsent: false,
                searchTokens: [firstName.toLowerCase(), lastName.toLowerCase(), email, memberNumber.toLowerCase()].filter(Boolean),
                createdAt: FieldValue.serverTimestamp(),
            });
        }
        // The welcome email and the counter both follow from this.
        tx.set(memberRef.collection('statusHistory').doc(), { from: previous, to: 'active', reason: `Joined on the website (${offerNote})`, source: 'join_page', effectiveAt: FieldValue.serverTimestamp() });
        tx.update(joinRef, { status: 'paid', memberId: memberRef.id, email, firstName, lastName, phone, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        return true;
    });
    if (!created)
        return { memberId: String((await joinRef.get()).get('memberId')) };
    // Keyed by the invoice, so Stripe's own invoice.paid message lands on the same record.
    const paymentId = String(session.invoice || session.id);
    await db.collection('payments').doc(paymentId).set({
        provider: 'stripe', providerPaymentId: paymentId, checkoutSessionId: session.id, stripeSubscriptionId: session.subscription || null, memberId: memberRef.id, memberName: `${firstName} ${lastName}`.trim(),
        amountMinor: Number(session.amount_total || 0), currency: 'GBP', status: 'confirmed', method: 'stripe', purpose: j.firstPaymentDate ? 'join_start_fee' : 'membership_first_month',
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // The lead they came from has joined, so the chasing stops.
    const lead = j.leadId ? await db.collection('leads').doc(String(j.leadId)).get()
        : email ? (await db.collection('leads').where('email', '==', email).limit(1).get()).docs[0] : undefined;
    if (lead?.exists)
        await lead.ref.update({ status: 'joined', joinedMemberId: memberRef.id, joinedMemberNumber: memberNumber || null, joinedAt: FieldValue.serverTimestamp(), nextCallAt: null, updatedAt: FieldValue.serverTimestamp(), notes: FieldValue.arrayUnion({ at: Date.now(), by: 'join page', text: `Joined online: ${j.planName}` }) });
    // Their app login is made for them, so all they do is choose a password.
    await ensureMemberLogin(db, memberRef.id).catch(error => console.error('join: app login not made', memberRef.id, error));
    // The welcome email goes from here. It used to rely on the email scan's status-history
    // query, which needs an index this project cannot create, so it never sent (found 3 Dec 2026).
    const passwordLink = j.token ? `https://ryfieldsgym.com/.netlify/functions/join-api?action=password&jr=${encodeURIComponent(joinId)}&t=${encodeURIComponent(String(j.token))}` : '';
    await queueEmail(db, `join-welcome-${memberRef.id}-${joinId}`, { kind: 'join_welcome', to: email, firstName, signoff: 'Paul & Becky', variables: {
            plan: String(j.planName || 'membership'), firstPayment: j.firstPaymentDate ? formatDate(String(j.firstPaymentDate)) : '', passwordLink,
        } }).catch(error => console.error('join: welcome email not queued', joinId, error));
    const count = await memberCount(db).catch(() => 0), offer = await loadOffer(db);
    await queueEmail(db, `join-alert-${joinId}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
            subject: `New member: ${firstName} ${lastName} (${j.planName})`.trim(),
            message: `${firstName} ${lastName} (${memberNumber}) has just joined on the website.\n\nPlan: ${j.planName}\nPaid: ${offerNote}\nPhone: ${phone || 'not given'}\nEmail: ${email}\n\nThat makes ${count}. ${Math.max(0, offer.target - count)} to go to ${offer.target}.\n\nThey are on the review list: date of birth, next of kin and health questions are collected in the app.`,
        } });
    await sendMetaEvent({ name: 'Purchase', eventId: `join-${joinId}`, email, phone: ukMobile(phone), firstName, lastName, metaLeadId: metaLeadIdOf(lead), valueMinor: Number(session.amount_total || 0), sourceUrl: `${baseOf(deps.base)}/join/` });
    return { memberId: memberRef.id };
}
export async function joinStatus(db, joinId, token) {
    const join = await db.collection('joinRequests').doc(joinId).get();
    if (!join.exists || !sameToken(join.get('token'), token))
        throw new JoinError('That link has expired. Give us a ring and we will sort it.', 404);
    const memberId = String(join.get('memberId') || '');
    const member = memberId ? await db.collection('members').doc(memberId).get() : null;
    const first = join.get('firstPaymentDate') ? String(join.get('firstPaymentDate')) : '';
    return {
        firstName: String(join.get('firstName') || ''), plan: String(join.get('planName') || ''), email: String(join.get('email') || ''),
        firstPayment: first ? formatDate(first) : '', amount: money(Number(join.get('planPriceMinor') || 0)), interval: String(join.get('planInterval') || 'monthly'),
        paid: Boolean(memberId), blocked: join.get('status') === 'blocked', alreadyMember: join.get('status') === 'already_member', memberNumber: String(member?.get('memberNumber') || ''),
    };
}
// ---------- Look rounds ----------
export const visitSchema = z.object({
    at: z.number().int(),
    firstName: z.string().trim().min(1).max(60), lastName: z.string().trim().max(60).optional().default(''),
    email: z.string().trim().toLowerCase().email().max(200),
    phone: z.string().trim().min(6).max(30),
    ref: z.string().max(200).optional(),
});
export async function bookVisit(db, raw, deps) {
    const parsed = visitSchema.safeParse(raw);
    if (!parsed.success)
        throw new JoinError('Please give your name, email and mobile, and pick a time.');
    const d = parsed.data, offer = await loadOffer(db);
    if (!upcomingVisitSlots(offer, deps.now).includes(d.at))
        throw new JoinError('That time is no longer available. Please pick another.', 409);
    const firstName = titleCaseName(d.firstName), lastName = titleCaseName(d.lastName || '');
    // One booking per person per time.
    const bookingRef = db.collection('visitBookings').doc(`${d.at}_${d.email.replace(/[^a-z0-9]/g, '_')}`);
    const full = await db.runTransaction(async (tx) => {
        const [same, taken] = await Promise.all([tx.get(bookingRef), tx.get(db.collection('visitBookings').where('slotAt', '==', Timestamp.fromMillis(d.at)))]);
        if (same.exists && same.get('status') === 'booked')
            return false;
        if (taken.docs.filter(b => b.get('status') === 'booked').length >= offer.visitCapacity)
            return true;
        tx.set(bookingRef, { slotAt: Timestamp.fromMillis(d.at), firstName, lastName, email: d.email, phone: d.phone, status: 'booked', createdAt: FieldValue.serverTimestamp() });
        return false;
    });
    if (full)
        throw new JoinError('Sorry, that time has just filled up. Please pick another.', 409);
    // Every look round is a lead, so it shows on the Leads board with the time.
    let lead = await leadFromRef(db, d.ref);
    if (!lead) {
        const saved = await saveLead(db, { firstName, lastName, email: d.email, phone: d.phone, source: 'website', formName: 'join page look round' });
        lead = await db.collection('leads').doc(saved.id).get();
    }
    const label = formatLondon(d.at);
    await lead.ref.update({
        status: 'booked', visitAt: Timestamp.fromMillis(d.at), nextCallAt: Timestamp.fromMillis(d.at + DAY), updatedAt: FieldValue.serverTimestamp(),
        notes: FieldValue.arrayUnion({ at: Date.now(), by: 'join page', text: `Booked a look round for ${label}` }),
    });
    await bookingRef.update({ leadId: lead.id });
    const joinLink = `https://ryfieldsgym.com/join/?r=${encodeURIComponent(`${lead.id}.${lead.get('unsubscribeToken') || ''}`)}#choose`;
    await queueEmail(db, `visit-booked-${bookingRef.id}`, { kind: 'visit_booked', to: d.email, firstName, signoff: 'Paul', variables: { when: label, link: joinLink } });
    await queueEmail(db, `visit-alert-${bookingRef.id}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
            subject: `Look round booked: ${firstName} ${lastName}, ${label}`.trim(),
            message: `${firstName} ${lastName} has booked a look round for ${label}.\n\nPhone: ${d.phone}\nEmail: ${d.email}\n\nThey get a reminder the day before. They are on the Leads board as Booked.`,
        } });
    await sendMetaEvent({ name: 'Schedule', eventId: `visit-${bookingRef.id}`, email: d.email, phone: ukMobile(d.phone), firstName, lastName, metaLeadId: lead.get('metaLeadId') || (lead.id.startsWith('meta_') ? lead.id.slice(5) : null), sourceUrl: `${baseOf(deps.base)}/join/` });
    return { when: label };
}
// "Not for me." Their answer is respected: no more emails or texts, and the lead is closed.
export async function notForMe(db, ref) {
    const lead = await leadFromRef(db, ref);
    if (!lead)
        return { ok: true };
    if (!['joined'].includes(String(lead.get('status'))))
        await lead.ref.update({
            status: 'lost', optedOut: true, optedOutAt: FieldValue.serverTimestamp(), optedOutVia: 'join_page', nextCallAt: null, updatedAt: FieldValue.serverTimestamp(),
            notes: FieldValue.arrayUnion({ at: Date.now(), by: 'join page', text: 'Said "not for me" on the join page. Chasing stopped.' }),
        });
    return { ok: true };
}
// ---------- Call back and waiting list ----------
export const contactSchema = z.object({
    firstName: z.string().trim().min(1).max(60), lastName: z.string().trim().max(60).optional().default(''),
    phone: z.string().trim().min(6).max(30),
    email: z.string().trim().toLowerCase().email().max(200).optional().or(z.literal('')),
    ref: z.string().max(200).optional(),
});
// "Ring me" or "put me on the waiting list". Either way it lands on the Leads board
// and Paul gets an alert with the number to ring.
export async function requestContact(db, raw, kind) {
    const parsed = contactSchema.safeParse(raw);
    if (!parsed.success)
        throw new JoinError('Please give your name and mobile.');
    const d = parsed.data, firstName = titleCaseName(d.firstName), lastName = titleCaseName(d.lastName || '');
    const what = kind === 'callback' ? 'Asked for a call back' : 'Joined the waiting list';
    let lead = await leadFromRef(db, d.ref);
    if (!lead) {
        const saved = await saveLead(db, { firstName, lastName, email: d.email || '', phone: d.phone, source: 'website', formName: kind === 'callback' ? 'join page call back' : 'join page waiting list' });
        lead = await db.collection('leads').doc(saved.id).get();
    }
    await lead.ref.update({
        ...(kind === 'callback' ? { nextCallAt: Timestamp.now() } : { waitingList: true, waitingListAt: FieldValue.serverTimestamp(), followUpStep: 99 /* no join emails while we are full */ }),
        ...(lead.get('phone') ? {} : { phone: d.phone }),
        updatedAt: FieldValue.serverTimestamp(),
        notes: FieldValue.arrayUnion({ at: Date.now(), by: 'join page', text: `${what} on the join page.` }),
    });
    await queueEmail(db, `${kind}-alert-${lead.id}-${Math.floor(Date.now() / 60000)}`, { kind: 'urgent_notice', to: alertTo(), firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
            subject: `${kind === 'callback' ? 'Ring back' : 'Waiting list'}: ${firstName} ${lastName}`.trim(),
            message: `${firstName} ${lastName}: ${what.toLowerCase()}.

Phone: ${d.phone}
Email: ${d.email || 'not given'}

They are on the Leads board.`,
        } });
    return { ok: true };
}
// Paying makes the app login. Nobody gets into the app without having bought something:
// the login is made here, linked to the member, and they only have to pick a password.
// Never touches a login that belongs to staff or to a different member.
export async function ensureMemberLogin(db, memberId) {
    const ref = db.collection('members').doc(memberId), m = await ref.get();
    if (!m.exists)
        return null;
    if (m.get('authUid'))
        return String(m.get('authUid'));
    const email = String(m.get('email') || '').trim().toLowerCase();
    if (!email)
        return null;
    const auth = getAuth();
    let user = await auth.getUserByEmail(email).catch(error => { if (error?.code === 'auth/user-not-found')
        return null; throw error; });
    if (user) {
        const claims = user.customClaims || {};
        if (claims.role && claims.role !== 'member')
            return null;
        if (claims.memberId && claims.memberId !== memberId) {
            const other = await db.collection('members').doc(String(claims.memberId)).get();
            if (other.exists)
                return null;
        }
        const linked = await db.collection('members').where('authUid', '==', user.uid).limit(1).get();
        if (!linked.empty && linked.docs[0].id !== memberId)
            return null;
    }
    else {
        user = await auth.createUser({ email, emailVerified: true, displayName: `${m.get('firstName') || ''} ${m.get('lastName') || ''}`.trim() || undefined });
    }
    await auth.setCustomUserClaims(user.uid, { ...(user.customClaims || {}), role: 'member', memberId });
    await ref.update({ authUid: user.uid, appLoginMadeAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return user.uid;
}
// "Set your password" from the thank-you page or the welcome email. Until they have a
// password this hands them a fresh set-password page; after that it is just the login.
export async function setPasswordLink(db, joinId, token, appBase) {
    const base = appBase.replace(/\/$/, '');
    const join = await db.collection('joinRequests').doc(joinId).get();
    if (!join.exists || !sameToken(join.get('token'), token) || !join.get('memberId'))
        return `${base}/login`;
    const uid = await ensureMemberLogin(db, String(join.get('memberId')));
    if (!uid)
        return `${base}/login`;
    const user = await getAuth().getUser(uid);
    if (user.providerData.some(p => p.providerId === 'password') || !user.email)
        return `${base}/login`;
    return ryfieldsResetLink(await getAuth().generatePasswordResetLink(user.email), base);
}
