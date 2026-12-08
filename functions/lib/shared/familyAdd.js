import { randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { queueEmail } from './emailOutbox.js';
import { ensureMemberLogin } from './publicJoin.js';
import { ryfieldsResetLink } from './email.js';
import { titleCaseName } from './text.js';
// Family add-on (Dec 2026, replaces Teen for new sign-ups; existing teens untouched).
//
// A paying member adds someone 13 or over who lives with them, for £20 a month on
// the paying member's card. Nothing is created until that first payment goes
// through: the details wait in familyRequests, and the Stripe webhook turns them
// into a linked member (linkedAdultMemberId = the payer). If they gave their own
// email, their app login is made and they are emailed a "choose your password" link.
export const FAMILY_TYPE_ID = 'family';
// Family Plus (£30, every class) is only offered to members who are on Gym Plus themselves.
export const FAMILY_PLUS_TYPE_ID = 'family_plus';
export const FAMILY_TYPES = [FAMILY_TYPE_ID, FAMILY_PLUS_TYPE_ID];
export const PLUS_PAYER_TYPES = ['gym_plus', 'gym_plus_annual'];
export const isFamilyType = (id) => FAMILY_TYPES.includes(String(id || ''));
export const FAMILY_PAYER_TYPES = ['gym', 'gym_plus', 'annual', 'gym_plus_annual'];
// Advertised as 13+, but Paul is happy to let people in from 12 and a half (4 Dec 2026).
export const FAMILY_MIN_AGE = 13;
export const FAMILY_MIN_MONTHS = 150;
export class FamilyError extends Error {
    code;
    constructor(message, code = 'failed-precondition') {
        super(message);
        this.code = code;
    }
}
export function ageInMonths(dob, now = Date.now()) {
    const born = new Date(`${dob}T00:00:00Z`), today = new Date(now);
    let months = (today.getUTCFullYear() - born.getUTCFullYear()) * 12 + (today.getUTCMonth() - born.getUTCMonth());
    if (today.getUTCDate() < born.getUTCDate())
        months--;
    return months;
}
export function ageOn(dob, now = Date.now()) {
    const born = new Date(`${dob}T00:00:00Z`), today = new Date(now);
    let age = today.getUTCFullYear() - born.getUTCFullYear();
    const m = today.getUTCMonth() - born.getUTCMonth();
    if (m < 0 || (m === 0 && today.getUTCDate() < born.getUTCDate()))
        age--;
    return age;
}
// Everything that must be true before we take any money.
export async function checkFamilyAdd(db, payerUid, input) {
    const mine = await db.collection('members').where('authUid', '==', payerUid).limit(1).get();
    const payer = mine.docs[0];
    if (!payer)
        throw new FamilyError('Only a member can add someone to their account.', 'permission-denied');
    if (payer.get('linkedAdultMemberId'))
        throw new FamilyError('Your membership already sits under someone else’s account, so only they can add people.', 'permission-denied');
    if (!FAMILY_PAYER_TYPES.includes(String(payer.get('membershipTypeId') || '')) || !['active', 'payment_failed'].includes(String(payer.get('membershipStatus') || '')))
        throw new FamilyError('You need a live Gym, Gym Plus or Annual membership to add someone you live with.');
    const age = ageOn(input.dob);
    if (!Number.isFinite(age) || ageInMonths(input.dob) < (Number(payer.get('familyMinMonths')) || FAMILY_MIN_MONTHS))
        throw new FamilyError('Family members need to be 12 and a half or over.', 'invalid-argument');
    if (age > 110)
        throw new FamilyError('Please check the date of birth.', 'invalid-argument');
    const firstName = titleCaseName(input.firstName), lastName = titleCaseName(input.lastName);
    const linked = await db.collection('members').where('linkedAdultMemberId', '==', payer.id).get();
    if (linked.docs.some(m => String(m.get('firstName')).toLowerCase() === firstName.toLowerCase() && String(m.get('lastName')).toLowerCase() === lastName.toLowerCase() && !['cancelled'].includes(String(m.get('membershipStatus')))))
        throw new FamilyError(`${firstName} is already on your account.`, 'already-exists');
    const email = (input.email || '').trim().toLowerCase();
    if (email) {
        if (email === String(payer.get('email') || '').toLowerCase())
            throw new FamilyError('Give them their own email, or leave it blank. Your email is already your login.', 'invalid-argument');
        const same = await db.collection('members').where('email', '==', email).get();
        if (same.docs.some(m => ['active', 'payment_failed', 'suspended', 'pending_payment'].includes(String(m.get('membershipStatus')))))
            throw new FamilyError('Someone with that email is already a member. Have a word with Paul or Becky and we will sort it.', 'already-exists');
    }
    const typeId = input.planId === FAMILY_PLUS_TYPE_ID ? FAMILY_PLUS_TYPE_ID : FAMILY_TYPE_ID;
    if (typeId === FAMILY_PLUS_TYPE_ID && !PLUS_PAYER_TYPES.includes(String(payer.get('membershipTypeId') || '')))
        throw new FamilyError('Family Plus is for members who are on Gym Plus themselves.');
    const type = await db.collection('membershipTypes').doc(typeId).get();
    if (!type.exists || (type.get('active') === false && type.get('pendingLaunch') !== true))
        throw new FamilyError('The family membership is not available just now.');
    const priceMinor = Number(type.get('priceMinor') || 0);
    if (!priceMinor)
        throw new FamilyError('The family membership has no price set.');
    return { payer, firstName, lastName, email, priceMinor, typeId, typeName: String(type.get('name') || 'Family') };
}
export async function createFamilyRequest(db, payerUid, input) {
    const c = await checkFamilyAdd(db, payerUid, input);
    const ref = db.collection('familyRequests').doc(), memberId = db.collection('members').doc().id, token = randomBytes(18).toString('hex');
    await ref.create({
        token, status: 'checkout', payerMemberId: c.payer.id, memberId,
        firstName: c.firstName, lastName: c.lastName, dob: input.dob, email: c.email, relationship: input.relationship.trim(),
        sameAddressConfirmed: true, priceMinor: c.priceMinor, typeId: c.typeId, typeName: c.typeName,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    return { requestId: ref.id, memberId, token, ...c };
}
// Called by the Stripe webhook once the first month is paid. Safe to run twice.
export async function completeFamilyAdd(db, requestId, session) {
    const reqRef = db.collection('familyRequests').doc(requestId);
    let memberId = '', memberNumber = '';
    const created = await db.runTransaction(async (tx) => {
        const r = await tx.get(reqRef);
        if (!r.exists || r.get('status') !== 'checkout')
            return false;
        const payerRef = db.collection('members').doc(String(r.get('payerMemberId'))), payer = await tx.get(payerRef);
        const counterRef = db.collection('counters').doc('members'), counter = await tx.get(counterRef);
        const next = Number(counter.get('next') || 1000) + 1;
        memberNumber = `RYF-${next}`;
        memberId = String(r.get('memberId'));
        const firstName = String(r.get('firstName')), lastName = String(r.get('lastName')), ownEmail = String(r.get('email') || '');
        const payerEmail = String(payer.get('email') || '').toLowerCase();
        tx.set(counterRef, { next }, { merge: true });
        const memberRef = db.collection('members').doc(memberId);
        tx.create(memberRef, {
            memberNumber, firstName, lastName, dob: r.get('dob'),
            email: ownEmail || payerEmail, ownEmail: Boolean(ownEmail), phone: payer.get('phone') || '',
            addressLine: payer.get('addressLine') || '', postcode: payer.get('postcode') || '',
            membershipTypeId: String(r.get('typeId') || FAMILY_TYPE_ID), membershipTypeName: String(r.get('typeName') || 'Family'), membershipStatus: 'active',
            priceMinor: Number(r.get('priceMinor') || session.amount_total || 0),
            paymentProvider: 'stripe', stripeCustomerId: session.customer || null, stripeSubscriptionId: session.subscription || null,
            cardFirstMonthPaidAt: FieldValue.serverTimestamp(), needsDirectDebit: false,
            linkedAdultMemberId: payerRef.id, guardianEmail: payerEmail, relationshipToGuardian: String(r.get('relationship') || ''),
            sameAddressConfirmedAt: FieldValue.serverTimestamp(), sameAddressConfirmedByMemberId: payerRef.id,
            source: 'family_add', familyRequestId: requestId, classCredits: 0, staffChecked: false, marketingConsent: false,
            searchTokens: [firstName.toLowerCase(), lastName.toLowerCase(), memberNumber.toLowerCase(), ...(ownEmail ? [ownEmail] : [])],
            createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        });
        tx.set(memberRef.collection('statusHistory').doc(), { from: 'none', to: 'active', reason: `Family member added by ${payer.get('firstName') || ''} ${payer.get('lastName') || ''}, first month paid by card`.trim(), source: 'family_add', effectiveAt: FieldValue.serverTimestamp() });
        tx.update(reqRef, { status: 'paid', memberNumber, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        return true;
    });
    if (!created)
        return { memberId: String((await reqRef.get()).get('memberId') || '') };
    const r = (await reqRef.get()).data() || {};
    const paymentId = String(session.invoice || session.id);
    await db.collection('payments').doc(paymentId).set({
        provider: 'stripe', providerPaymentId: paymentId, checkoutSessionId: session.id, stripeSubscriptionId: session.subscription || null, memberId,
        memberName: `${r.firstName} ${r.lastName}`.trim(), paidByMemberId: r.payerMemberId, amountMinor: Number(session.amount_total || 0), currency: 'GBP',
        status: 'confirmed', method: 'stripe', purpose: 'membership_first_month', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (r.email) {
        await ensureMemberLogin(db, memberId).catch(error => console.error('family: app login not made', memberId, error));
        const payer = await db.collection('members').doc(String(r.payerMemberId)).get();
        const passwordLink = `https://ryfieldsgym.com/.netlify/functions/join-api?action=password&fr=${encodeURIComponent(requestId)}&t=${encodeURIComponent(String(r.token))}`;
        await queueEmail(db, `family-welcome-${memberId}`, { kind: 'family_welcome', to: String(r.email), firstName: String(r.firstName), signoff: 'Paul & Becky', variables: {
                addedBy: `${payer.get('firstName') || ''}`.trim() || 'Your family member', passwordLink,
            } }).catch(error => console.error('family: welcome not queued', memberId, error));
    }
    await queueEmail(db, `family-alert-${requestId}`, { kind: 'urgent_notice', to: process.env.LEAD_ALERT_EMAIL?.trim() || process.env.ADMIN_EMAIL?.trim() || 'ryfieldsgym@gmail.com', firstName: 'Paul', signoff: 'Ryfields Gym app', variables: {
            subject: `New family member: ${r.firstName} ${r.lastName}`,
            message: `${r.firstName} ${r.lastName} (${memberNumber}) has been added as a family member (${r.relationship || 'relationship not given'}) and their first month is paid.`,
        } }).catch(() => { });
    return { memberId };
}
const sameToken = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
// "Choose your password" link from the family welcome email.
export async function familyPasswordLink(db, requestId, token, appBase) {
    const base = appBase.replace(/\/$/, '');
    const r = await db.collection('familyRequests').doc(requestId).get();
    if (!r.exists || !sameToken(r.get('token'), token) || r.get('status') !== 'paid' || !r.get('email'))
        return `${base}/login`;
    const uid = await ensureMemberLogin(db, String(r.get('memberId')));
    if (!uid)
        return `${base}/login`;
    const user = await getAuth().getUser(uid);
    if (user.providerData.some(p => p.providerId === 'password') || !user.email)
        return `${base}/login`;
    return ryfieldsResetLink(await getAuth().generatePasswordResetLink(user.email, { url: `${base}/login` }), base);
}
