import { FieldValue } from 'firebase-admin/firestore';
import { syncJoinedLeads, ukMobile } from './leads.js';
import { leadJoinRef } from './trialEligibility.js';
import { DEFAULT_OFFER, FOLLOW_UP_DELAYS_DAYS, FOLLOW_UP_STEPS, leadEmailHtml, leadEmailText, leadMessage } from './leadMessages.js';
import { SMS_STEPS_WHEN_EMAIL_TOO, SmsOptedOut, smsText } from './leadSms.js';
const DAY = 86400000;
// A step that is more than this late (the system was switched off, say) is
// skipped rather than sent, so nobody gets "thanks for getting in touch" a week on.
const STALE_AFTER = 3 * DAY;
const MAX_FAILURES = 3;
// Which ways we can reach this lead at this step.
export function channelsFor(lead, step, canSms) {
    const sms = canSms && Boolean(lead.mobile) && (!lead.email || SMS_STEPS_WHEN_EMAIL_TOO.includes(step));
    return { email: Boolean(lead.email), sms };
}
// What should happen to this lead right now: send the next step, skip a stale
// one, or nothing.
export function nextAction(lead, now, canSms = false) {
    if (lead.status !== 'new' || lead.optedOut || lead.alreadyMemberId)
        return null;
    if (!lead.email && !(canSms && lead.mobile))
        return null;
    if (lead.followUpFailures >= MAX_FAILURES)
        return null;
    const step = lead.followUpStep;
    if (step >= FOLLOW_UP_STEPS)
        return null;
    const dueAt = lead.createdAt + (FOLLOW_UP_DELAYS_DAYS[step] ?? 0) * DAY;
    if (now < dueAt)
        return null;
    return { step, action: now - dueAt > STALE_AFTER ? 'skip' : 'send' };
}
export const unsubscribeUrl = (baseUrl, id, token) => `${baseUrl.replace(/\/$/, '')}/.netlify/functions/lead-unsubscribe?id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`;
export async function runLeadFollowUps(db, deps) {
    // One brand new lead straight from the advert skips the tidy-up, so its first message goes in seconds.
    if (!deps.onlyLeadId)
        await syncJoinedLeads(db);
    const settings = await db.collection('systemConfig').doc('leadFollowUp').get();
    if (settings.get('enabled') !== true)
        return { enabled: false, sent: 0, skipped: 0, failed: 0 };
    const offer = String(settings.get('offer') || DEFAULT_OFFER);
    const canSms = Boolean(deps.sendSms);
    const result = { enabled: true, sent: 0, skipped: 0, failed: 0 };
    const open = deps.onlyLeadId
        ? [await db.collection('leads').doc(deps.onlyLeadId).get()].filter(doc => doc.exists && doc.get('status') === 'new')
        : (await db.collection('leads').where('status', '==', 'new').get()).docs;
    for (const doc of open) {
        const lead = {
            status: String(doc.get('status') || ''), optedOut: doc.get('optedOut') === true, alreadyMemberId: doc.get('alreadyMemberId') || null,
            email: String(doc.get('email') || ''), mobile: ukMobile(doc.get('whatsapp') || doc.get('phone')), createdAt: doc.get('createdAt')?.toMillis?.() || 0,
            followUpStep: Number(doc.get('followUpStep') || 0), followUpFailures: Number(doc.get('followUpFailures') || 0),
        };
        const todo = nextAction(lead, deps.now, canSms);
        if (!todo || !lead.createdAt)
            continue;
        // Claim the step first, so two overlapping runs can never both send it.
        const claimed = await db.runTransaction(async (tx) => {
            const fresh = await tx.get(doc.ref);
            if (Number(fresh.get('followUpStep') || 0) !== todo.step || fresh.get('status') !== 'new' || fresh.get('optedOut') === true)
                return false;
            tx.update(doc.ref, { followUpStep: todo.step + 1, updatedAt: FieldValue.serverTimestamp() });
            return true;
        });
        if (!claimed)
            continue;
        if (todo.action === 'skip') {
            result.skipped++;
            continue;
        }
        const way = channelsFor(lead, todo.step, canSms);
        // A personal link to the join page (prices, hours, the three choices) with their details filled in.
        const joinUrl = `${deps.baseUrl.replace(/\/$/, '')}/join/?r=${encodeURIComponent(leadJoinRef(doc.id, doc.get('unsubscribeToken')))}`;
        const firstName = String(doc.get('firstName') || '');
        const delivered = [];
        let optedOut = false, problem = null;
        // Text first: if they have already replied STOP we find out before emailing.
        if (way.sms && deps.sendSms && lead.mobile) {
            try {
                await deps.sendSms({ to: lead.mobile, body: smsText(todo.step, { firstName, offer, joinUrl }) });
                delivered.push('sms');
            }
            catch (error) {
                if (error instanceof SmsOptedOut)
                    optedOut = true;
                else
                    problem = error;
            }
        }
        if (way.email && !optedOut) {
            try {
                const message = leadMessage(todo.step, { firstName, goal: String(doc.get('goal') || ''), offer, joinUrl });
                const link = unsubscribeUrl(deps.baseUrl, doc.id, String(doc.get('unsubscribeToken') || ''));
                await deps.send({ to: lead.email, subject: message.subject, text: leadEmailText(message.text, link), html: leadEmailHtml(message.text, link) });
                delivered.push('email');
            }
            catch (error) {
                problem = error;
            }
        }
        if (optedOut) {
            await doc.ref.update({ optedOut: true, optedOutAt: FieldValue.serverTimestamp(), optedOutVia: 'sms_stop' });
            result.skipped++;
        }
        else if (delivered.length) {
            // Anything that went out counts as the step done, so a half-failed step is
            // never repeated on the channel that did work.
            await doc.ref.update({ lastFollowUpAt: FieldValue.serverTimestamp(), followUps: FieldValue.arrayUnion({ step: todo.step, at: deps.now, via: delivered }) });
            if (problem)
                console.error('Lead follow-up partly failed', doc.id, problem);
            result.sent++;
        }
        else {
            // Nothing went out: put the step back so the next run tries again, up to three times.
            await doc.ref.update({ followUpStep: todo.step, followUpFailures: FieldValue.increment(1) });
            console.error('Lead follow-up failed', doc.id, problem);
            result.failed++;
        }
    }
    return result;
}
