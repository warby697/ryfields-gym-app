import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { assertNotBlocked } from '../shared/blocked.js';
// Joining: first month on a card, Direct Debit from then on.
//
// A new Direct Debit takes 7 to 10 days to collect anything, so a joiner can be
// training for a fortnight before we learn their payment has bounced. Taking the
// first month by card fixes that: it either works there and then or it does not.
//
// The card is set up as a monthly subscription rather than a one-off, so anyone
// who never gets round to the Direct Debit simply gets charged again next month
// instead of training for free. When the Direct Debit is set up later, the card
// subscription is stopped at the end of the month already paid for, and the
// Direct Debit starts on that same date. No gap, and never both at once.
// membershipTypeId: the plan picked in the app. Nothing is saved on the member until
// the payment goes through (the Stripe webhook records it), so backing out of the
// payment form leaves the account exactly as it was.
const schema = z.object({ memberId: z.string().min(1), embedded: z.boolean().optional(), membershipTypeId: z.string().min(1).max(60).optional() });
export const startMembershipCardCheckout = onCall({ enforceAppCheck: true }, async (request) => {
    if (!request.auth)
        throw new HttpsError('unauthenticated', 'Sign-in is required.');
    const input = schema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'That membership request is not valid.');
    const db = getFirestore();
    const member = await db.collection('members').doc(input.data.memberId).get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const callerMemberId = String(request.auth.token.memberId || '');
    const isTheirOwn = member.get('authUid') === request.auth.uid;
    // A teen's membership is paid for by the adult it sits under, who is the one
    // being billed for it. Same rule as setting up their Direct Debit.
    const isResponsibleAdult = Boolean(callerMemberId) && member.get('linkedAdultMemberId') === callerMemberId;
    if (!isTheirOwn && !isResponsibleAdult && !['staff', 'admin'].includes(String(request.auth.token.role)))
        throw new HttpsError('permission-denied', 'You cannot pay for this account.');
    await assertNotBlocked(db, { firstName: member.get('firstName'), lastName: member.get('lastName'), dob: member.get('dob'), email: member.get('email'), phone: member.get('phone') }, 'start a membership');
    const picked = input.data.membershipTypeId;
    // A family member whose paying member has left may take their own membership.
    const familyFreed = ['family', 'family_plus'].includes(String(member.get('membershipTypeId'))) && Boolean(member.get('familyPayerLeftAt'));
    if (picked && !familyFreed && !['none', 'cancelled', 'pending_payment', ''].includes(String(member.get('membershipStatus') || 'none')))
        throw new HttpsError('failed-precondition', 'This account already has a membership.');
    const typeId = picked || String(member.get('membershipTypeId') || '');
    const type = typeId ? await db.collection('membershipTypes').doc(typeId).get() : null;
    if (!type?.exists || (type.get('active') === false && type.get('pendingLaunch') !== true))
        throw new HttpsError('failed-precondition', 'Choose a membership first.');
    const amount = Number(type.get('priceMinor') || 0);
    if (!amount)
        throw new HttpsError('failed-precondition', 'That membership has no price set.');
    // Monthly plans renew monthly on the card; the Annual plan renews yearly.
    const yearly = String(type.get('billingInterval') || 'monthly') === 'annual';
    const already = String(member.get('stripeSubscriptionId') || '');
    if (already && member.get('cardFirstMonthPaidAt'))
        throw new HttpsError('failed-precondition', 'This membership has already been paid for. Refresh the app and it will show you what is left to do.');
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret)
        throw new HttpsError('failed-precondition', 'Card payments are not set up on this site.');
    const base = (process.env.CONTEXT === 'dev' ? 'http://localhost:8888' : process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '');
    // The card receipt goes to whoever is paying, not to the young person.
    let payerEmail = String(member.get('email') || '');
    if (!isTheirOwn && callerMemberId) {
        const payer = await db.collection('members').doc(callerMemberId).get();
        if (payer.exists && payer.get('email'))
            payerEmail = String(payer.get('email'));
    }
    const embedded = input.data.embedded === true;
    const form = new URLSearchParams({
        mode: 'subscription',
        ...(embedded
            ? { ui_mode: 'embedded', redirect_on_completion: 'never' }
            : { success_url: `${base}/?joined=success&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${base}/` }),
        customer_email: payerEmail,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'gbp',
        'line_items[0][price_data][unit_amount]': String(amount),
        'line_items[0][price_data][recurring][interval]': yearly ? 'year' : 'month',
        'line_items[0][price_data][product_data][name]': String(type.get('name') || 'Ryfields Gym membership'),
        'metadata[kind]': 'membership_start',
        'metadata[member_id]': member.id,
        'metadata[membership_type_id]': typeId,
        'metadata[paid_by_member_id]': isTheirOwn ? '' : callerMemberId,
        'subscription_data[metadata][kind]': 'membership_start',
        'subscription_data[metadata][member_id]': member.id,
        'subscription_data[metadata][membership_type_id]': typeId,
    });
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret.trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
    });
    const session = await res.json();
    if (!res.ok || (!session.url && !session.client_secret))
        throw new HttpsError('internal', session.error?.message || 'The payment page could not be opened.');
    return { url: session.url || null, clientSecret: session.client_secret || null, sessionId: session.id };
});
