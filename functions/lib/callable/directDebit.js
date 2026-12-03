import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
// Direct GoCardless call reading config from process.env (works in the Netlify dispatcher).
async function gcRequest(path, opts = {}) {
    const token = process.env.GOCARDLESS_ACCESS_TOKEN;
    if (!token)
        throw new HttpsError('failed-precondition', 'Direct Debit is not available just yet. Please contact the gym.');
    const cleanToken = token.trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '');
    const environment = cleanToken.startsWith('live_') ? 'live' : cleanToken.startsWith('sandbox_') ? 'sandbox' : String(process.env.GOCARDLESS_ENVIRONMENT || 'live').trim().toLowerCase();
    const base = environment === 'live' ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com';
    const res = await fetch(base + path, {
        method: opts.method || 'GET',
        headers: { Authorization: `Bearer ${cleanToken}`, 'GoCardless-Version': '2015-07-06', 'Content-Type': 'application/json', Accept: 'application/json', ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}) },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json();
    if (!res.ok)
        throw new HttpsError('internal', json?.error?.message || 'GoCardless request failed.');
    const key = Object.keys(json).find(k => k !== 'meta');
    return (key ? json[key] : json);
}
const schema = z.object({ memberId: z.string().min(1) });
export const startDirectDebit = onCall({ enforceAppCheck: true }, async (request) => {
    if (!request.auth)
        throw new HttpsError('unauthenticated', 'Sign-in is required.');
    const p = schema.safeParse(request.data);
    if (!p.success)
        throw new HttpsError('invalid-argument', 'Member is required.');
    const db = getFirestore(), memberRef = db.collection('members').doc(p.data.memberId), snap = await memberRef.get();
    if (!snap.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const role = request.auth.token.role;
    // The gym is unstaffed, so payment is always self-serve. As well as paying for
    // themselves, a member can set up the Direct Debit for a young person on their
    // account - they are the one being billed for it.
    const callerMemberId = String(request.auth.token.memberId || '');
    const isTheirOwn = snap.get('authUid') === request.auth.uid;
    const isResponsibleAdult = Boolean(callerMemberId) && snap.get('linkedAdultMemberId') === callerMemberId;
    if (!isTheirOwn && !isResponsibleAdult && !['staff', 'admin'].includes(String(role)))
        throw new HttpsError('permission-denied', 'You cannot set up payment for this member.');
    // Staff can sign someone up in person with a later first payment date; that member goes straight to the Direct Debit.
    if (String(snap.get('membershipStatus') || '') === 'pending_payment' && !snap.get('cardFirstMonthPaidAt') && !snap.get('scheduledDirectDebitStart'))
        throw new HttpsError('failed-precondition', 'The first month is paid by card, and the Direct Debit is set up after that. Open the app and it will show you the card payment.');
    await assertNotBlocked(db, { firstName: snap.get('firstName'), lastName: snap.get('lastName'), dob: snap.get('dob'), email: snap.get('email'), phone: snap.get('phone') }, 'set up a Direct Debit');
    const typeId = String(snap.get('membershipTypeId') || '');
    const type = await db.collection('membershipTypes').doc(typeId).get();
    if (!type.exists)
        throw new HttpsError('failed-precondition', 'Membership type not found.');
    const appBase = (process.env.CONTEXT === 'dev' ? 'http://localhost:8888' : process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '');
    const idem = `member-${memberRef.id}-dd-${Date.now()}`;
    // Mandate-only billing request; the recurring subscription is created by the webhook once the mandate is set up.
    const billing = await gcRequest('/billing_requests', { method: 'POST', idempotencyKey: idem, body: { billing_requests: { mandate_request: { scheme: 'bacs' }, metadata: { member_id: memberRef.id, membership_type_id: typeId } } } });
    // Prefill the hosted page with what we already hold so the member isn't retyping their signup details.
    const prefilled = { country_code: 'GB' };
    // A Direct Debit must be in the name of whoever owns the bank account. When a
    // parent is paying for a young person on their account, that is the parent -
    // prefilling the child's name would put the mandate in the wrong name.
    const payer = isResponsibleAdult && !isTheirOwn
        ? (await db.collection('members').doc(callerMemberId).get())
        : snap;
    const email = String(payer.get('email') || ''), given = String(payer.get('firstName') || ''), family = String(payer.get('lastName') || ''), address = String(payer.get('addressLine') || ''), postcode = String(payer.get('postcode') || '');
    if (email)
        prefilled.email = email;
    if (given)
        prefilled.given_name = given;
    if (family)
        prefilled.family_name = family;
    if (address)
        prefilled.address_line1 = address;
    if (postcode)
        prefilled.postal_code = postcode;
    const flow = await gcRequest('/billing_request_flows', { method: 'POST', idempotencyKey: `${idem}-flow`, body: { billing_request_flows: { redirect_uri: `${appBase}/payment/return`, exit_uri: `${appBase}/`, prefilled_customer: prefilled, links: { billing_request: billing.id } } } });
    await memberRef.update({ gocardlessBillingRequestId: billing.id, paidForByMemberId: isResponsibleAdult && !isTheirOwn ? callerMemberId : null, paymentSetupStartedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return { authorisationUrl: flow.authorisation_url };
});
// Signing someone up in person with a later first payment. Staff pick the plan and the date the
// first Direct Debit should be taken; the member then sets the Direct Debit up on their own phone
// (no card). They can train from the moment it is set up, and nothing is collected until that date.
// The date has to be far enough away for GoCardless to collect on it.
const scheduleSchema = z.object({ memberId: z.string().min(1), membershipTypeId: z.string().min(1), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export const scheduleMembershipStart = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const p = scheduleSchema.safeParse(request.data);
    if (!p.success)
        throw new HttpsError('invalid-argument', 'Choose a plan and a date for the first payment.');
    const start = new Date(`${p.data.startDate}T00:00:00Z`), today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const days = Math.round((start.getTime() - today.getTime()) / 86400000);
    if (Number.isNaN(days) || start.toISOString().slice(0, 10) !== p.data.startDate)
        throw new HttpsError('invalid-argument', 'That date is not valid.');
    if (days < 7 || days > 45)
        throw new HttpsError('invalid-argument', 'The first payment has to be between a week and six weeks from today.');
    const db = getFirestore(), ref = db.collection('members').doc(p.data.memberId);
    const [member, type] = await Promise.all([ref.get(), db.collection('membershipTypes').doc(p.data.membershipTypeId).get()]);
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    if (!['none', 'cancelled', ''].includes(String(member.get('membershipStatus') || 'none')))
        throw new HttpsError('failed-precondition', 'This person already has a membership.');
    if (!type.exists || type.get('active') === false)
        throw new HttpsError('failed-precondition', 'That membership is unavailable.');
    if (type.get('requiresAdult') === true || p.data.membershipTypeId === 'teen')
        throw new HttpsError('failed-precondition', 'A teen membership is added from the adult’s account, so it cannot be set up this way.');
    await assertNotBlocked(db, { firstName: member.get('firstName'), lastName: member.get('lastName'), dob: member.get('dob'), email: member.get('email'), phone: member.get('phone') }, 'start a membership');
    const name = String(type.get('name') || p.data.membershipTypeId);
    await ref.update({ membershipTypeId: p.data.membershipTypeId, membershipTypeName: name, membershipStatus: 'pending_payment', scheduledDirectDebitStart: p.data.startDate, needsReview: true, reviewReason: `Signed up in person: ${name}, first payment ${p.data.startDate}`, reviewRequestedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    await writeAudit(request.auth.uid, 'member.membership.schedule', 'member', ref.id, null, { membershipTypeId: p.data.membershipTypeId, startDate: p.data.startDate });
    return { ok: true };
});
import '../config.js';
import { assertNotBlocked } from '../shared/blocked.js';
import { writeAudit } from '../shared/audit.js';
import { requireStaff } from '../shared/auth.js';
