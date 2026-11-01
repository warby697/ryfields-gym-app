import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { requireStaff } from '../shared/auth.js';
import { canStartTrial, TRIAL_CLASS_CREDITS, trialEndsAtFrom } from '../domain/trial.js';
import { writeAudit } from '../shared/audit.js';
import { assertNotBlocked } from '../shared/blocked.js';
import { queueEmail } from '../shared/emailOutbox.js';
import { ukMobile } from '../shared/leads.js';
// "Start my free week". Gives a new member seven days of gym access and one class,
// with nothing to pay. One free week per person: the member record, and anyone else
// who has had one on the same mobile number, are both checked.
const schema = z.object({ memberId: z.string().min(1) });
// The same mobile can be stored many ways (07700 900123, +447700900123 ...).
function phoneVariants(raw) {
    const mobile = ukMobile(raw);
    if (!mobile)
        return [];
    const national = `0${mobile.slice(2)}`;
    return [...new Set([String(raw), national, `${national.slice(0, 5)} ${national.slice(5)}`, `+${mobile}`, mobile])];
}
const when = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' });
export const startFreeTrial = onCall({ enforceAppCheck: true }, async (request) => {
    if (!request.auth)
        throw new HttpsError('unauthenticated', 'Sign-in is required.');
    const parsed = schema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That request is not valid.');
    const db = getFirestore(), ref = db.collection('members').doc(parsed.data.memberId), snap = await ref.get();
    if (!snap.exists || snap.get('authUid') !== request.auth.uid)
        throw new HttpsError('permission-denied', 'You cannot start a free week on this account.');
    const person = { firstName: snap.get('firstName'), lastName: snap.get('lastName'), dob: snap.get('dob'), email: snap.get('email'), phone: snap.get('phone') };
    await assertNotBlocked(db, person, 'start a free week');
    const can = canStartTrial({ membershipStatus: snap.get('membershipStatus'), trialStartedAt: snap.get('trialStartedAt'), trialEligible: snap.get('trialEligible') });
    if (!can.ok)
        throw new HttpsError('failed-precondition', can.reason);
    // A gym should know who is training and have their health questions answered.
    if (!(snap.get('dob') && snap.get('phone') && snap.get('parq') && snap.get('nextOfKin')?.name)) {
        throw new HttpsError('failed-precondition', 'Please complete your details and health questions first, under My details, then start your free week.');
    }
    for (const variant of phoneVariants(snap.get('phone'))) {
        const same = await db.collection('members').where('phone', '==', variant).get();
        if (same.docs.some(other => other.id !== ref.id && other.get('trialStartedAt'))) {
            throw new HttpsError('failed-precondition', 'A free week has already been used with this phone number. Give Paul or Becky a shout and we will sort you out.');
        }
    }
    const now = Date.now(), endsMs = trialEndsAtFrom(now);
    await db.runTransaction(async (tx) => {
        const fresh = await tx.get(ref);
        if (fresh.get('trialStartedAt'))
            throw new HttpsError('failed-precondition', 'You have already had your free week.');
        tx.update(ref, {
            trialStartedAt: Timestamp.fromMillis(now), trialEndsAt: Timestamp.fromMillis(endsMs),
            classCredits: Math.max(Number(fresh.get('classCredits') || 0), TRIAL_CLASS_CREDITS), updatedAt: FieldValue.serverTimestamp(),
        });
    });
    await writeAudit(request.auth.uid, 'member.trial.start', 'member', ref.id, null, { endsAt: endsMs });
    const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '');
    await queueEmail(db, `trial-started-${ref.id}`, { kind: 'trial_started', to: String(snap.get('email') || ''), firstName: String(snap.get('firstName') || ''), variables: { endsOn: when(endsMs), link: base } });
    return { endsAt: endsMs };
});
// Staff choose to offer someone a free week, for example a referral from a friend.
// It only makes the offer appear on their home screen: they still start it
// themselves, after their health questions.
export const offerFreeWeek = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const parsed = schema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That request is not valid.');
    const ref = getFirestore().collection('members').doc(parsed.data.memberId), snap = await ref.get();
    if (!snap.exists)
        throw new HttpsError('not-found', 'Member not found.');
    if (snap.get('trialStartedAt'))
        throw new HttpsError('failed-precondition', 'They have already had their free week.');
    if (!['', 'none'].includes(String(snap.get('membershipStatus') || '')))
        throw new HttpsError('failed-precondition', 'They already have, or have had, a membership.');
    await ref.update({ trialEligible: true, trialOfferedByUid: request.auth.uid, updatedAt: FieldValue.serverTimestamp() });
    await writeAudit(request.auth.uid, 'member.trial.offer', 'member', ref.id, null, {});
    return { ok: true };
});
