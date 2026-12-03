import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { assertNotBlocked } from '../shared/blocked.js';
import { restartMembership } from './membershipControl.js';
const displaySchema = z.object({ locationId: z.string().min(1).max(100) });
const tokenSchema = z.object({ token: z.string().min(20).max(300), memberId: z.string().min(1) });
const manualSchema = z.object({ locationId: z.string().min(1), memberId: z.string().min(1) });
const searchSchema = z.object({ text: z.string().trim().min(4).max(60) });
const digest = (token) => createHash('sha256').update(token).digest('hex');
// The screen sits in the entrance all day, so a short life buys us nothing and
// turns members away when their phone reopens an older check-in link. Entitlement
// is checked on every scan regardless, which is the control that actually matters.
const challengeLifetimeMs = 30 * 24 * 60 * 60_000;
// A check-in counts as arriving for a class if one the member has booked starts
// within this window. Turning up 45 min early or 20 min late still counts.
const classCheckInEarlyMs = 45 * 60_000;
const classCheckInLateMs = 20 * 60_000;
const londonDateKey = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
function requireCheckInOperator(request) { if (!request.auth || !['kiosk', 'staff', 'admin'].includes(String(request.auth.token.role)))
    throw new HttpsError('permission-denied', "This tablet isn’t signed in as the gym check-in yet. Sign in with the kiosk account and you can start checking members in."); }
export const createCheckInChallenge = onCall({ enforceAppCheck: true }, async (request) => { requireCheckInOperator(request); const parsed = displaySchema.safeParse(request.data); if (!parsed.success)
    throw new HttpsError('invalid-argument', 'Location is required.'); const db = getFirestore(), token = randomBytes(32).toString('base64url'), expiresAt = Timestamp.fromMillis(Date.now() + challengeLifetimeMs), hash = digest(token); await db.collection('checkInChallenges').doc(hash).create({ locationId: parsed.data.locationId, expiresAt, createdAt: FieldValue.serverTimestamp(), createdByUid: request.auth.uid }); await db.collection('checkInDisplays').doc(parsed.data.locationId).set({ challengeHash: hash, expiresAt, updatedAt: FieldValue.serverTimestamp() }, { merge: true }); return { token, expiresAt: expiresAt.toMillis() }; });
async function createVisit(memberId, locationId, method, actorUid) { const db = getFirestore(), memberRef = db.collection('members').doc(memberId), visitRef = db.collection('visits').doc(), statusRef = db.collection('gymStatus').doc('current'), feedRef = db.collection('checkInFeed').doc('latest'), now = Timestamp.now(), scheduledCheckoutAt = Timestamp.fromMillis(now.toMillis() + 3_600_000), dateKey = londonDateKey(now.toDate()); const whoIsThis = await memberRef.get(); if (whoIsThis.exists)
    await assertNotBlocked(db, { firstName: whoIsThis.get('firstName'), lastName: whoIsThis.get('lastName'), dob: whoIsThis.get('dob'), email: whoIsThis.get('email'), phone: whoIsThis.get('phone') }, 'check in at the door'); const outcome = await db.runTransaction(async (transaction) => { const member = await transaction.get(memberRef); if (!member.exists)
    throw new HttpsError('not-found', "We can’t find a membership on your account. If that’s a mistake, give Paul or Becky a shout and we’ll sort it out. Otherwise, have a look in the shop and grab a membership, day pass or class pass."); const status = member.get('membershipStatus'); const wasSuspended = status === 'suspended'; const awaitingPayment = status === 'pending_payment'; const membershipOk = status === 'active' || status === 'payment_failed' || wasSuspended; const trialEndsAt = member.get('trialEndsAt'); const trialOk = !membershipOk && !!trialEndsAt && trialEndsAt.toMillis() > now.toMillis(); const trialEnded = !membershipOk && !trialOk && !!trialEndsAt; const paymentWarning = status === 'payment_failed'; const openQuery = db.collection('visits').where('memberId', '==', memberId).where('checkedOutAt', '==', null).limit(1), [open, gymStatus, memberVisits] = await Promise.all([transaction.get(openQuery), transaction.get(statusRef), transaction.get(db.collection('visits').where('memberId', '==', memberId))]), existing = open.docs[0]; const dueSessions = await transaction.get(db.collection('classSessions').where('startsAt', '>=', Timestamp.fromMillis(now.toMillis() - classCheckInLateMs)).where('startsAt', '<=', Timestamp.fromMillis(now.toMillis() + classCheckInEarlyMs))), dueClasses = []; for (const session of dueSessions.docs) {
    if (session.get('status') !== 'scheduled')
        continue;
    const bookingRef = session.ref.collection('bookings').doc(memberId), booking = await transaction.get(bookingRef);
    if (!booking.exists || booking.get('status') !== 'confirmed')
        continue;
    dueClasses.push({ sessionRef: session.ref, bookingRef, name: String(session.get('nameSnapshot') || 'class') });
} const forClass = dueClasses.length > 0; const alreadyToday = memberVisits.docs.some(visit => { const at = visit.get('checkedInAt'); return !!at && londonDateKey(at.toDate()) === dateKey; }); if (alreadyToday && !forClass)
    throw new HttpsError('already-exists', "You’re already checked in for today. Enjoy your session!"); let dayPassRef = null; if (!membershipOk && !trialOk && !forClass) {
    const passes = await transaction.get(db.collection('dayPasses').where('purchasedByMemberId', '==', memberId));
    const usable = passes.docs.find(pass => String(pass.get('status')) === 'available');
    if (usable)
        dayPassRef = usable.ref;
} if (!membershipOk && !trialOk && !forClass && !dayPassRef)
    throw new HttpsError('failed-precondition', awaitingPayment ? "Your first payment isn’t done yet, so we can’t check you in. Open the app to finish it, or have a word with Paul or Becky." : trialEnded ? "Your free week has finished. Open the app and choose a membership to keep training, or speak to Paul or Becky." : "You don't currently have an active membership, day pass or class booking, so we can't check you in. Please visit the shop and get yourself a pass for today, or speak to Paul or Becky if you need more help."); const entitlement = membershipOk ? 'membership' : trialOk ? 'trial' : forClass ? 'class_booking' : 'day_pass'; if (existing) {
    const due = existing.get('scheduledCheckoutAt');
    if (due.toMillis() > now.toMillis())
        throw new HttpsError('already-exists', "Already checked in and good to go — enjoy your session!");
    transaction.update(existing.ref, { checkedOutAt: due, checkoutReason: 'automatic', updatedAt: FieldValue.serverTimestamp() });
} transaction.create(visitRef, { memberId, authUid: member.get('authUid') || null, memberName: `${member.get('firstName')} ${member.get('lastName')}`, locationId, method, checkedInAt: now, scheduledCheckoutAt, checkedOutAt: null, checkoutReason: null, checkedInByUid: actorUid || null, entitlement, visitType: forClass ? 'class' : 'gym', classSessionIds: dueClasses.map(item => item.sessionRef.id), countsTowardOccupancy: !forClass, createdAt: FieldValue.serverTimestamp() }); transaction.set(feedRef, { outcome: 'welcome', firstName: member.get('firstName') || '', entitlement, classes: dueClasses.map(item => item.name), paymentWarning, restarted: wasSuspended, at: FieldValue.serverTimestamp() }); if (dayPassRef)
    transaction.update(dayPassRef, { status: 'used', usedAt: FieldValue.serverTimestamp(), visitId: visitRef.id }); for (const item of dueClasses) {
    transaction.set(item.sessionRef.collection('attendance').doc(memberId), { memberId, attended: true, markedAt: FieldValue.serverTimestamp(), method: 'kiosk_checkin', visitId: visitRef.id });
    transaction.update(item.bookingRef, { status: 'attended', updatedAt: FieldValue.serverTimestamp() });
} if (!forClass) {
    const sameDay = gymStatus.exists && gymStatus.get('dateKey') === dateKey;
    transaction.set(statusRef, { now: Math.max(0, Number(gymStatus.get('now') || 0) + (existing ? 0 : 1)), today: (sameDay ? Number(gymStatus.get('today') || 0) : 0) + 1, dateKey, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
} return { visitId: visitRef.id, memberName: `${member.get('firstName')} ${member.get('lastName')}`, scheduledCheckoutAt: scheduledCheckoutAt.toMillis(), paymentWarning, entitlement, restarted: wasSuspended, classes: dueClasses.map(item => item.name) }; }); if (outcome.restarted)
    await restartMembership(memberId, 'Came back in and scanned at the door', null); return outcome; }
async function recordCheckInFailure(input) {
    try {
        const db = getFirestore();
        let memberName = null, memberNumber = null;
        if (input.memberId) {
            const member = await db.collection('members').doc(input.memberId).get();
            if (member.exists) {
                memberName = `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim();
                memberNumber = String(member.get('memberNumber') || '') || null;
            }
        }
        await Promise.all([input.benign ? Promise.resolve() : db.collection('checkInFailures').add({ ...input, memberName, memberNumber, at: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp() }), db.collection('checkInFeed').doc('latest').set({ outcome: input.benign ? 'info' : 'problem', firstName: (memberName || '').split(' ')[0] || '', reason: input.reason, at: FieldValue.serverTimestamp() }),]);
    }
    catch (error) {
        console.error('Could not record the check-in failure', error);
    }
}
export const memberCheckIn = onCall({ enforceAppCheck: true }, async (request) => {
    const attempted = String(request.data?.memberId || '') || null;
    try {
        if (!request.auth)
            throw new HttpsError('unauthenticated', "Sign in to the app first, then scan the code and we’ll check you straight in.");
        const parsed = tokenSchema.safeParse(request.data);
        if (!parsed.success)
            throw new HttpsError('invalid-argument', "We couldn’t read that code. Give it another scan and we’ll get you in.");
        const db = getFirestore(), member = await db.collection('members').doc(parsed.data.memberId).get();
        if (!member.exists || member.get('authUid') !== request.auth.uid)
            throw new HttpsError('permission-denied', "Your account isn’t linked to this membership properly, so we can’t check you in. Give Paul or Becky a shout and we’ll fix it in a minute.");
        const hash = digest(parsed.data.token), challenge = await db.collection('checkInChallenges').doc(hash).get();
        if (!challenge.exists || challenge.get('expiresAt').toMillis() < Date.now())
            throw new HttpsError('failed-precondition', "That code has run out. There’s a fresh one on the screen — give that a scan."); // Any code the gym screen has issued works until it expires. Requiring the
        // *currently displayed* one added no real protection (rotation and expiry are
        // both 12h) and refused anyone who scanned while the tablet was reloading.
        const locationId = String(challenge.get('locationId'));
        return await createVisit(parsed.data.memberId, locationId, 'venue_qr');
    }
    catch (error) {
        await recordCheckInFailure({ reason: error instanceof Error ? error.message : 'Unknown check-in error', memberId: attempted, method: 'venue_qr', authUid: request.auth?.uid || null, benign: error?.code === 'already-exists', });
        throw error;
    }
});
export const searchCheckInMembers = onCall({ enforceAppCheck: true }, async (request) => { requireCheckInOperator(request); const parsed = searchSchema.safeParse(request.data); if (!parsed.success)
    throw new HttpsError('invalid-argument', 'Type at least four letters.'); const needle = parsed.data.text.toLocaleLowerCase('en-GB'), snapshot = await getFirestore().collection('members').limit(500).get(), matches = snapshot.docs.flatMap(item => { const firstName = String(item.get('firstName') || ''), lastName = String(item.get('lastName') || ''), name = `${firstName} ${lastName}`.trim(); if (!name.toLocaleLowerCase('en-GB').includes(needle))
    return []; return [{ id: item.id, name, plan: String(item.get('membershipTypeName') || item.get('membershipTypeId') || 'No membership'), status: String(item.get('membershipStatus') || 'inactive') }]; }).slice(0, 10); return { members: matches }; });
export const staffCheckIn = onCall({ enforceAppCheck: true }, async (request) => { const attempted = String(request.data?.memberId || '') || null; try {
    requireCheckInOperator(request);
    const parsed = manualSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Member and location are required.');
    return await createVisit(parsed.data.memberId, parsed.data.locationId, 'staff_search', request.auth.uid);
}
catch (error) {
    await recordCheckInFailure({ reason: error instanceof Error ? error.message : 'Unknown check-in error', memberId: attempted, method: 'staff_search', authUid: request.auth?.uid || null, benign: error?.code === 'already-exists', });
    throw error;
} });
import '../config.js';
