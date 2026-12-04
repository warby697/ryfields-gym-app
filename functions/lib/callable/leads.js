import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { requireAdmin, requireLeadsAccess } from '../shared/auth.js';
import { sendEmail } from '../shared/email.js';
import { DEFAULT_OFFER, FOLLOW_UP_STEPS, leadEmailHtml, leadEmailText, leadMessage } from '../shared/leadMessages.js';
import { smsText } from '../shared/leadSms.js';
import { leadJoinRef } from '../shared/trialEligibility.js';
import { parseLeadFile } from '../shared/leadImport.js';
import { CALL_OUTCOMES, callOutcomeUpdate, londonDayStart } from '../shared/leadCalls.js';
import { LEAD_STATUSES, saveLead, syncJoinedLeads } from '../shared/leads.js';
// Reads and writes go through here rather than the browser, so the leads
// collection stays closed to the client and firestore.rules needs no change.
const ms = (value) => value?.toMillis?.() ?? null;
export const listLeads = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    await syncJoinedLeads(getFirestore());
    const snapshot = await getFirestore().collection('leads').orderBy('createdAt', 'desc').limit(500).get();
    return {
        leads: snapshot.docs.map(doc => ({
            id: doc.id, firstName: doc.get('firstName') || '', lastName: doc.get('lastName') || '', email: doc.get('email') || '', phone: doc.get('phone') || '',
            whatsapp: doc.get('whatsapp') || null, goal: doc.get('goal') || '', source: doc.get('source') || '', campaign: doc.get('campaign') || '', adName: doc.get('adName') || '',
            status: doc.get('status') || 'new', notes: doc.get('notes') || [], optedOut: doc.get('optedOut') === true, repeatEnquiries: Number(doc.get('repeatEnquiries') || 0),
            nextCallAt: ms(doc.get('nextCallAt')), trialEndsAt: ms(doc.get('trialEndsAt')), lastCalledAt: ms(doc.get('lastCalledAt')), callAttempts: Number(doc.get('callAttempts') || 0),
            keenness: String(doc.get('keenness') || ''), bestTime: String(doc.get('bestTime') || ''), area: String(doc.get('area') || ''), nearby: typeof doc.get('nearby') === 'boolean' ? doc.get('nearby') : null,
            joinRef: leadJoinRef(doc.id, doc.get('unsubscribeToken')), joinedMemberNumber: doc.get('joinedMemberNumber') || null, followUpStep: Number(doc.get('followUpStep') || 0), followUpFailures: Number(doc.get('followUpFailures') || 0),
            alreadyMemberId: doc.get('alreadyMemberId') || null, createdAt: ms(doc.get('createdAt')), lastContactedAt: ms(doc.get('lastContactedAt')),
            visitAt: ms(doc.get('visitAt')), archived: doc.get('archived') === true,
        })),
    };
});
const addSchema = z.object({
    firstName: z.string().trim().min(1).max(60), lastName: z.string().trim().max(60).optional(),
    phone: z.string().trim().max(30).optional(), email: z.string().trim().email().max(120).optional().or(z.literal('')),
    goal: z.string().trim().max(200).optional(),
});
export const addLead = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    const parsed = addSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'A first name is needed, and the email must be valid if given.');
    if (!parsed.data.phone && !parsed.data.email)
        throw new HttpsError('invalid-argument', 'Add a phone number or an email so someone can follow up.');
    return saveLead(getFirestore(), { ...parsed.data, source: 'manual', createdBy: request.auth.uid });
});
const updateSchema = z.object({
    id: z.string().min(1).max(100), status: z.enum(LEAD_STATUSES).optional(),
    note: z.string().trim().max(500).optional(), optedOut: z.boolean().optional(),
    // When the look round is booked for (milliseconds). Null clears it.
    visitAt: z.number().int().min(1e12).max(4e12).nullable().optional(),
    // The marketing list: off the board and the call list, kept until they unsubscribe.
    archived: z.boolean().optional(),
});
export const updateLead = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    const parsed = updateSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That update is not valid.');
    const { id, status, note, optedOut, visitAt, archived } = parsed.data;
    const ref = getFirestore().collection('leads').doc(id), snapshot = await ref.get();
    if (!snapshot.exists)
        throw new HttpsError('not-found', 'That lead no longer exists.');
    const update = { updatedAt: FieldValue.serverTimestamp() };
    if (status) {
        update.status = status;
        if (status === 'contacted')
            update.lastContactedAt = FieldValue.serverTimestamp();
        if (status === 'joined' || status === 'lost')
            update.nextCallAt = null;
        if (status === 'new') {
            update.nextCallAt = Timestamp.now();
            update.callAttempts = 0;
        }
    }
    if (typeof optedOut === 'boolean')
        update.optedOut = optedOut;
    if (typeof archived === 'boolean') {
        update.archived = archived;
        update.archivedAt = archived ? FieldValue.serverTimestamp() : null;
        if (archived)
            update.nextCallAt = null;
    }
    const by = String(request.auth.token.email || request.auth.uid), entries = [];
    if (visitAt === null)
        update.visitAt = FieldValue.delete();
    if (typeof visitAt === 'number') {
        update.visitAt = Timestamp.fromMillis(visitAt);
        // Ask how it went the day after the visit.
        update.nextCallAt = Timestamp.fromMillis(londonDayStart(visitAt, 1));
        const when = new Date(visitAt).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
        entries.push({ at: Date.now() + 1, by, text: `Look round booked for ${when}.` });
    }
    if (typeof archived === 'boolean')
        entries.push({ at: Date.now() - 1, by, text: archived ? 'Moved to the marketing list.' : 'Back on the board.' });
    if (note)
        entries.push({ at: Date.now(), by, text: note });
    if (entries.length)
        update.notes = FieldValue.arrayUnion(...entries);
    await ref.update(update);
    return { ok: true };
});
// The switch for the automatic follow-up emails. Off until an admin turns it on.
const settingsRef = () => getFirestore().collection('systemConfig').doc('leadFollowUp');
export const getLeadSettings = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    const snapshot = await settingsRef().get();
    const offer = String(snapshot.get('offer') || DEFAULT_OFFER);
    const smsReady = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);
    const texts = Array.from({ length: FOLLOW_UP_STEPS }, (_, step) => smsText(step, { firstName: 'Sam', offer, joinUrl: 'https://app.ryfieldsgym.com/join/' }));
    const retention = await getFirestore().collection('systemConfig').doc('retention').get();
    return { enabled: snapshot.get('enabled') === true, offer, smsReady, texts, retention: retention.get('enabled') === true };
});
const settingsSchema = z.object({ enabled: z.boolean().optional(), offer: z.string().trim().min(3).max(80).optional(), retention: z.boolean().optional() });
export const setLeadSettings = onCall({ enforceAppCheck: true }, async (request) => {
    requireAdmin(request);
    const parsed = settingsSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That setting is not valid.');
    const { retention, ...leadSettings } = parsed.data;
    // The member check-in emails (gone quiet, milestones, one month in) have their own switch.
    if (typeof retention === 'boolean')
        await getFirestore().collection('systemConfig').doc('retention').set({ enabled: retention, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.uid }, { merge: true });
    if (Object.keys(leadSettings).length)
        await settingsRef().set({ ...leadSettings, updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.uid }, { merge: true });
    return { ok: true };
});
// Emails all four follow-ups to the admin's own address, so the wording can be
// read exactly as a lead would see it before anything goes out for real.
export const previewLeadEmails = onCall({ enforceAppCheck: true }, async (request) => {
    requireAdmin(request);
    const to = String(request.auth.token.email || '').trim();
    const apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM;
    if (!to)
        throw new HttpsError('failed-precondition', 'Your account has no email address to send the preview to.');
    if (!apiKey || !from)
        throw new HttpsError('failed-precondition', 'Email sending is not set up.');
    const offer = String((await settingsRef().get()).get('offer') || DEFAULT_OFFER);
    for (let step = 0; step < FOLLOW_UP_STEPS; step++) {
        const message = leadMessage(step, { firstName: 'Sam', goal: 'Build strength', offer, joinUrl: 'https://app.ryfieldsgym.com/join/' });
        const link = 'https://app.ryfieldsgym.com/';
        await sendEmail({ to, from, apiKey, subject: `[Preview ${step + 1} of ${FOLLOW_UP_STEPS}] ${message.subject}`, text: leadEmailText(message.text, link), html: leadEmailHtml(message.text, link) });
    }
    return { sentTo: to };
});
// Brings in leads from a spreadsheet downloaded from Meta. Importing the same file
// twice is safe: Meta's lead ids and the usual email/phone check catch repeats.
export const importLeads = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    const parsed = z.object({ text: z.string().min(1).max(3_000_000) }).safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That file could not be read.');
    const { leads, skipped, problem } = parseLeadFile(parsed.data.text);
    if (problem)
        throw new HttpsError('invalid-argument', problem);
    if (leads.length > 1000)
        throw new HttpsError('invalid-argument', 'That file has more than 1,000 leads. Please split it up.');
    const db = getFirestore();
    let added = 0, alreadyHad = 0;
    for (const lead of leads) {
        const saved = await saveLead(db, { ...lead, metaLeadId: lead.metaLeadId || undefined, source: 'meta', imported: true, createdAtMs: lead.createdAtMs, createdBy: request.auth.uid });
        if (saved.duplicate)
            alreadyHad++;
        else
            added++;
    }
    return { added, alreadyHad, skipped };
});
// "I called them, and this is what happened." The caller taps one outcome; the app
// works out the status, the next call date and the note.
const callSchema = z.object({ id: z.string().min(1).max(100), outcome: z.enum(CALL_OUTCOMES), days: z.number().int().min(1).max(14).optional() });
export const logCall = onCall({ enforceAppCheck: true }, async (request) => {
    requireLeadsAccess(request);
    const parsed = callSchema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'That call could not be recorded.');
    const ref = getFirestore().collection('leads').doc(parsed.data.id), snapshot = await ref.get();
    if (!snapshot.exists)
        throw new HttpsError('not-found', 'That lead no longer exists.');
    // The same "no answer" tapped again within a couple of minutes is a double tap, not another call.
    const lastCalled = ms(snapshot.get('lastCalledAt'));
    if (parsed.data.outcome === 'no_answer' && lastCalled && Date.now() - lastCalled < 120000)
        return { ok: true, duplicate: true, note: 'Already logged a moment ago.' };
    const result = callOutcomeUpdate({ status: String(snapshot.get('status') || 'new'), callAttempts: Number(snapshot.get('callAttempts') || 0) }, parsed.data.outcome, parsed.data.days ?? 1, Date.now());
    const by = String(request.auth.token.email || request.auth.uid);
    await ref.update({
        ...(result.status ? { status: result.status } : {}),
        ...(result.status === 'contacted' ? { lastContactedAt: FieldValue.serverTimestamp() } : {}),
        nextCallAt: result.nextCallAt === null ? null : Timestamp.fromMillis(result.nextCallAt), callAttempts: result.callAttempts,
        lastCalledAt: FieldValue.serverTimestamp(), notes: FieldValue.arrayUnion({ at: Date.now(), by, text: result.note }), updatedAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, note: result.note };
});
