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
    if (String(snap.get('membershipStatus') || '') === 'pending_payment' && !snap.get('cardFirstMonthPaidAt'))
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
import '../config.js';
import { assertNotBlocked } from '../shared/blocked.js';
