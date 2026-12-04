import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { assertNotBlocked } from '../shared/blocked.js';
import { createFamilyRequest, FamilyError } from '../shared/familyAdd.js';
// A member adding someone they live with: details now, first month on their card,
// and the account itself is only made once that payment clears (see familyAdd.ts).
const schema = z.object({
    firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    email: z.string().trim().email().max(200).optional().or(z.literal('')),
    relationship: z.string().trim().min(1).max(60),
    sameAddress: z.literal(true),
    planId: z.enum(['family', 'family_plus']).optional(),
    embedded: z.boolean().optional(),
});
export const startFamilyAdd = onCall({ enforceAppCheck: true }, async (request) => {
    if (!request.auth)
        throw new HttpsError('unauthenticated', 'Please sign in first.');
    const parsed = schema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Please fill in their name, date of birth and how they are related, and tick that you live together.');
    const db = getFirestore();
    await assertNotBlocked(db, { firstName: parsed.data.firstName, lastName: parsed.data.lastName, dob: parsed.data.dob, email: parsed.data.email || '', phone: '' }, 'join');
    let r;
    try {
        r = await createFamilyRequest(db, request.auth.uid, { ...parsed.data, sameAddress: true });
    }
    catch (error) {
        if (error instanceof FamilyError)
            throw new HttpsError(error.code, error.message);
        throw error;
    }
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret)
        throw new HttpsError('failed-precondition', 'Card payments are not set up on this site.');
    const base = (process.env.CONTEXT === 'dev' ? 'http://localhost:8888' : process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '');
    const embedded = parsed.data.embedded === true;
    const form = new URLSearchParams({
        mode: 'subscription',
        ...(embedded ? { ui_mode: 'embedded', redirect_on_completion: 'never' } : { success_url: `${base}/profile?family=added`, cancel_url: `${base}/profile` }),
        customer_email: String(r.payer.get('email') || ''),
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'gbp',
        'line_items[0][price_data][unit_amount]': String(r.priceMinor),
        'line_items[0][price_data][recurring][interval]': 'month',
        'line_items[0][price_data][product_data][name]': `Ryfields Gym ${r.typeName}: ${r.firstName} ${r.lastName}`,
        'metadata[kind]': 'family_add',
        'metadata[family_request_id]': r.requestId,
        'metadata[paid_by_member_id]': r.payer.id,
        // On the subscription, so later monthly payments land on the family member's record.
        'subscription_data[metadata][member_id]': r.memberId,
        'subscription_data[metadata][paid_by_member_id]': r.payer.id,
        'subscription_data[description]': `Family membership for ${r.firstName} ${r.lastName}, paid by ${r.payer.get('firstName') || ''} ${r.payer.get('lastName') || ''}`.trim(),
    });
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${secret.trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    const session = await res.json();
    if (!res.ok)
        throw new HttpsError('internal', session.error?.message || 'The card payment could not be started.');
    await db.collection('familyRequests').doc(r.requestId).update({ checkoutSessionId: session.id || null });
    return { url: session.url || null, clientSecret: session.client_secret || null, requestId: r.requestId };
});
