import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { addExercise, cleanSets, emptyPlan, londonDate, moveExercise, planForDay, removeExercise, renameDay, swapExercise } from '../shared/workoutLog.js';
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
const scopeField = z.enum(['today', 'always']).default('always');
async function changePlan(memberId, scope, change) {
    const ref = getFirestore().collection('members').doc(memberId);
    const date = londonDate(Date.now());
    await getFirestore().runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        // No plan from the gym yet? Start from a blank week the member builds themselves.
        const base = snapshot.get('trainingPlan')?.days ? snapshot.get('trainingPlan') : emptyPlan();
        const temporary = snapshot.get('planToday');
        const run = (plan) => { try {
            return change(plan);
        }
        catch (error) {
            throw new HttpsError('invalid-argument', error.message);
        } };
        if (scope === 'today') {
            const next = run(planForDay(base, temporary, date));
            transaction.update(ref, { planToday: { date, plan: next }, updatedAt: FieldValue.serverTimestamp() });
            return;
        }
        const next = run(base);
        const update = { trainingPlan: next, updatedAt: FieldValue.serverTimestamp() };
        // Keep today's own version in step, unless the change does not fit it (then today's version is left alone).
        if (temporary?.date === date && temporary.plan) {
            try {
                update.planToday = { date, plan: change(temporary.plan) };
            }
            catch { /* leave today's version as it is */ }
        }
        transaction.update(ref, update);
    });
}
const swapSchema = z.object({ day: z.string().min(1).max(20), from: z.string().min(1).max(80), to: z.string().trim().min(1).max(60), scope: scopeField });
export const swapPlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = swapSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Type the exercise you want instead.');
    await changePlan(memberId, parsed.data.scope, plan => swapExercise(plan, parsed.data.day, parsed.data.from, parsed.data.to));
    return { ok: true };
});
const addSchema = z.object({ day: z.string().min(1).max(20), name: z.string().trim().min(1).max(60), at: z.number().int().min(0).max(30).optional(), scope: scopeField });
export const addPlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = addSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Type the exercise you want.');
    await changePlan(memberId, parsed.data.scope, plan => addExercise(plan, parsed.data.day, parsed.data.name, parsed.data.at));
    return { ok: true };
});
const removeSchema = z.object({ day: z.string().min(1).max(20), name: z.string().min(1).max(80), scope: scopeField });
export const removePlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = removeSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That exercise could not be removed.');
    await changePlan(memberId, parsed.data.scope, plan => removeExercise(plan, parsed.data.day, parsed.data.name));
    return { ok: true };
});
const moveSchema = z.object({ day: z.string().min(1).max(20), name: z.string().min(1).max(80), direction: z.enum(['up', 'down']), scope: scopeField });
export const movePlanExercise = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = moveSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That move is not valid.');
    await changePlan(memberId, parsed.data.scope, plan => moveExercise(plan, parsed.data.day, parsed.data.name, parsed.data.direction));
    return { ok: true };
});
const renameSchema = z.object({ day: z.string().min(1).max(20), title: z.string().trim().min(1).max(40), scope: scopeField });
export const renamePlanDay = onCall({ enforceAppCheck: true }, async (request) => {
    const memberId = await ownMemberId(request);
    const parsed = renameSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Give the day a name.');
    await changePlan(memberId, parsed.data.scope, plan => renameDay(plan, parsed.data.day, parsed.data.title));
    return { ok: true };
});
