import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { addExercise, cleanSets, londonDate, moveExercise, removeAddedExercise, swapExercise } from '../shared/workoutLog.js';
// A member's own weights and reps, set by set. Stored one document per member per day
// in `workoutLogs`, and read back through here so the collection stays closed to the browser.
async function ownMemberId(request) {
    if (!request.auth)
        throw new HttpsError('unauthenticated', 'Sign-in is required.');
    const memberId = String(request.auth.token.memberId || '');
    if (!memberId)
        throw new HttpsError('permission-denied', 'This account is not a member.');
    const member = await getFirestore().collection('members').doc(memberId).get();
    if (!member.exists || member.get('authUid') !== request.auth.uid)
        throw new HttpsError('permission-denied', 'You cannot log workouts for this account.');
    return memberId;
}
const saveSchema = z.object({
    exercise: z.string().trim().min(1).max(80),
    sets: z.array(z.object({ weight: z.number().min(0).max(1000).nullable().optional(), reps: z.number().int().min(0).max(500).nullable().optional() })).max(10),
});
export const saveWorkoutSets = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = saveSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Those numbers are not valid.');
    const sets = cleanSets(parsed.data.sets);
    const date = londonDate(Date.now());
    const ref = getFirestore().collection('workoutLogs').doc(`${memberId}_${date}`);
    await getFirestore().runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const entries = (snapshot.get('entries') || []).filter(entry => entry.exercise !== parsed.data.exercise);
        if (sets.length)
            entries.push({ exercise: parsed.data.exercise, sets });
        transaction.set(ref, { memberId, date, entries, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    return { ok: true, date };
});
// The last 90 days of logs, newest first, so the app can show "last time" and a history.
export const getWorkoutLogs = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const snapshot = await getFirestore().collection('workoutLogs').where('memberId', '==', memberId).get();
    const since = londonDate(Date.now() - 90 * 86400000);
    const logs = snapshot.docs
        .map(doc => ({ date: String(doc.get('date') || ''), entries: (doc.get('entries') || []) }))
        .filter(log => log.date >= since)
        .sort((a, b) => b.date.localeCompare(a.date));
    return { logs, today: londonDate(Date.now()) };
});
// "I'd rather do a different exercise." Changes this member's own copy of the plan only.
const swapSchema = z.object({ day: z.string().min(1).max(20), from: z.string().min(1).max(80), to: z.string().trim().min(1).max(60) });
export const swapPlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = swapSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Type the exercise you want instead.');
    const ref = getFirestore().collection('members').doc(memberId);
    await getFirestore().runTransaction(async (transaction) => {
        const plan = (await transaction.get(ref)).get('trainingPlan');
        if (!plan?.days)
            throw new HttpsError('failed-precondition', 'You do not have a training plan yet.');
        let next;
        try {
            next = swapExercise(plan, parsed.data.day, parsed.data.from, parsed.data.to);
        }
        catch (error) {
            throw new HttpsError('invalid-argument', error.message);
        }
        transaction.update(ref, { trainingPlan: next, updatedAt: FieldValue.serverTimestamp() });
    });
    return { ok: true };
});
// Add an exercise to a day, or take off one the member added. Their own copy of the plan only.
const addSchema = z.object({ day: z.string().min(1).max(20), name: z.string().trim().min(1).max(60) });
const changeAdded = (change) => async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = addSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Type the exercise you want.');
    const ref = getFirestore().collection('members').doc(memberId);
    await getFirestore().runTransaction(async (transaction) => {
        const plan = (await transaction.get(ref)).get('trainingPlan');
        if (!plan?.days)
            throw new HttpsError('failed-precondition', 'You do not have a training plan yet.');
        let next;
        try {
            next = change(plan, parsed.data.day, parsed.data.name);
        }
        catch (error) {
            throw new HttpsError('invalid-argument', error.message);
        }
        transaction.update(ref, { trainingPlan: next, updatedAt: FieldValue.serverTimestamp() });
    });
    return { ok: true };
};
export const addPlanExercise = onCall({ enforceAppCheck: true }, request => changeAdded(addExercise)(request));
export const removePlanExercise = onCall({ enforceAppCheck: true }, request => changeAdded(removeAddedExercise)(request));
const moveSchema = z.object({ day: z.string().min(1).max(20), name: z.string().min(1).max(80), direction: z.enum(['up', 'down']) });
export const movePlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = moveSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That move is not valid.');
    const ref = getFirestore().collection('members').doc(memberId);
    await getFirestore().runTransaction(async (transaction) => {
        const plan = (await transaction.get(ref)).get('trainingPlan');
        if (!plan?.days)
            throw new HttpsError('failed-precondition', 'You do not have a training plan yet.');
        let next;
        try {
            next = moveExercise(plan, parsed.data.day, parsed.data.name, parsed.data.direction);
        }
        catch (error) {
            throw new HttpsError('invalid-argument', error.message);
        }
        transaction.update(ref, { trainingPlan: next, updatedAt: FieldValue.serverTimestamp() });
    });
    return { ok: true };
});
