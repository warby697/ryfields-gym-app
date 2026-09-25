import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { writeAudit } from '../shared/audit.js';
import { requireStaff } from '../shared/auth.js';
import { queueEmail } from '../shared/emailOutbox.js';
import { cancelGoCardless, cancelStripe, pauseGoCardless, pauseStripe, readGoCardless, resumeGoCardless, resumeStripe } from '../shared/paymentProviders.js';
// Suspending and cancelling a membership from the staff area.
//
// Suspending holds the money as well as the membership: the Direct Debit is
// paused at GoCardless with no end date, so nothing is collected until the
// member comes back. A suspended member is flagged for review so they stay
// visible rather than quietly disappearing.
//
// Cancelling stops the subscription for good but leaves the Direct Debit
// instruction itself in place, so someone re-joining does not have to set it
// up from scratch.
const schema = z.object({ memberId: z.string().min(1), reason: z.string().trim().max(500).optional() });
async function pausePayments(member) {
    const gc = String(member.get('gocardlessSubscriptionId') || '');
    if (gc) {
        const current = await readGoCardless(gc);
        if (current.status === 'paused')
            return { paymentsHandled: true, note: 'Direct Debit was already paused' };
        if (current.status !== 'active')
            return { paymentsHandled: false, note: `Direct Debit is "${current.status}", so nothing was paused` };
        await pauseGoCardless(gc);
        return { paymentsHandled: true, note: 'Direct Debit paused until they come back' };
    }
    const stripeId = String(member.get('stripeSubscriptionId') || '');
    if (stripeId) {
        await pauseStripe(stripeId);
        return { paymentsHandled: true, note: 'Card payments paused until they come back' };
    }
    return { paymentsHandled: false, note: 'Nothing to pause: they do not pay by Direct Debit or card here' };
}
async function stopPayments(member) {
    const gc = String(member.get('gocardlessSubscriptionId') || '');
    if (gc) {
        const current = await readGoCardless(gc);
        if (['cancelled', 'finished'].includes(current.status))
            return { paymentsHandled: true, note: 'Direct Debit had already stopped' };
        await cancelGoCardless(gc);
        return { paymentsHandled: true, note: 'Direct Debit cancelled' };
    }
    const stripeId = String(member.get('stripeSubscriptionId') || '');
    if (stripeId) {
        await cancelStripe(stripeId);
        return { paymentsHandled: true, note: 'Card subscription cancelled' };
    }
    return { paymentsHandled: false, note: 'Nothing to cancel: they do not pay by Direct Debit or card here' };
}
// Used by the staff button and by the door when a suspended member scans in.
export async function restartMembership(memberId, why, actorUid) {
    const db = getFirestore(), ref = db.collection('members').doc(memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    let note = 'Nothing to restart: they do not pay by Direct Debit or card here', ok = false;
    try {
        const gc = String(member.get('gocardlessSubscriptionId') || '');
        const stripeId = String(member.get('stripeSubscriptionId') || '');
        if (gc) {
            const current = await readGoCardless(gc);
            if (current.status === 'paused') {
                await resumeGoCardless(gc);
                note = 'Direct Debit restarted';
                ok = true;
            }
            else {
                note = `Direct Debit is "${current.status}", so it was left alone`;
                ok = current.status === 'active';
            }
        }
        else if (stripeId) {
            await resumeStripe(stripeId);
            note = 'Card payments restarted';
            ok = true;
        }
    }
    catch (error) {
        // Never keep somebody standing at the door because a payment provider is
        // slow or unhappy. Let them in, and put it in front of staff instead.
        note = `Payments could not be restarted automatically: ${error instanceof Error ? error.message : 'unknown problem'}`;
        ok = false;
    }
    await ref.update({
        membershipStatus: 'active', resumedAt: FieldValue.serverTimestamp(), suspendedAt: null,
        ...(ok ? { needsReview: false, reviewReason: null } : { needsReview: true, reviewReason: `Back in and training, but ${note.toLowerCase()}` }),
        updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection('statusHistory').add({
        from: 'suspended', to: 'active', reason: `${why}. ${note}`,
        source: actorUid ? 'staff' : 'door', actorUid, effectiveAt: FieldValue.serverTimestamp(),
    });
    return { note, paymentsHandled: ok };
}
export const suspendMembership = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = schema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'Those suspension details are not valid.');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const from = String(member.get('membershipStatus') || '');
    if (from === 'suspended')
        throw new HttpsError('failed-precondition', 'That membership is already suspended.');
    if (!['active', 'payment_failed'].includes(from))
        throw new HttpsError('failed-precondition', `A ${from} membership cannot be suspended.`);
    const outcome = await pausePayments(member);
    const reason = input.data.reason || 'Suspended by staff';
    await ref.update({
        membershipStatus: 'suspended', suspendedAt: FieldValue.serverTimestamp(), suspendedByUid: request.auth.uid,
        suspendReason: reason, resumedAt: null,
        // Suspended is open ended, so keep them on the review list to be chased.
        needsReview: true, reviewReason: `Suspended: ${reason}`,
        updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection('statusHistory').add({
        from, to: 'suspended', reason: `${reason}. ${outcome.note}`, source: 'staff',
        actorUid: request.auth.uid, effectiveAt: FieldValue.serverTimestamp(),
    });
    // Tell them it is paused. The reason stays on their record, not in the email.
    await queueEmail(db, `membership-paused-${ref.id}-${Date.now()}`, {
        kind: 'membership_paused', to: String(member.get('email') || ''),
        firstName: String(member.get('firstName') || ''), signoff: 'Paul & Becky', variables: {},
    });
    await writeAudit(request.auth.uid, 'membership.suspend', 'member', ref.id, { from }, { reason, payments: outcome.note });
    return { ok: true, ...outcome };
});
export const cancelMembership = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = schema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'Those cancellation details are not valid.');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const from = String(member.get('membershipStatus') || '');
    if (from === 'cancelled')
        throw new HttpsError('failed-precondition', 'That membership is already cancelled.');
    const outcome = await stopPayments(member);
    const reason = input.data.reason || 'Cancelled by staff';
    await ref.update({
        membershipStatus: 'cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelledByUid: request.auth.uid,
        cancelReason: reason, suspendedAt: null,
        // Staff did this on purpose, so it does not need chasing on the dashboard.
        cancellationAcknowledged: true, needsReview: false, reviewReason: null,
        updatedAt: FieldValue.serverTimestamp(),
    });
    // The status history entry is what triggers the goodbye email.
    await ref.collection('statusHistory').add({
        from, to: 'cancelled', reason: `${reason}. ${outcome.note}`, source: 'staff',
        actorUid: request.auth.uid, effectiveAt: FieldValue.serverTimestamp(),
    });
    // Send the goodbye ourselves rather than leaving it to the status watcher,
    // which cannot run the kind of query it would need on this project.
    await queueEmail(db, `membership-cancelled-${ref.id}-${Date.now()}`, {
        kind: 'membership_cancelled', to: String(member.get('email') || ''),
        firstName: String(member.get('firstName') || ''), signoff: 'Paul & Becky', variables: {},
    });
    await writeAudit(request.auth.uid, 'membership.cancel', 'member', ref.id, { from }, { reason, payments: outcome.note });
    return { ok: true, ...outcome };
});
export const restartMembershipForMember = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = schema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'Those details are not valid.');
    const db = getFirestore();
    const member = await db.collection('members').doc(input.data.memberId).get();
    if (String(member.get('membershipStatus') || '') !== 'suspended')
        throw new HttpsError('failed-precondition', 'That membership is not suspended.');
    const result = await restartMembership(input.data.memberId, input.data.reason || 'Restarted by staff', request.auth.uid);
    await writeAudit(request.auth.uid, 'membership.restart', 'member', input.data.memberId, null, result);
    return { ok: true, ...result };
});
