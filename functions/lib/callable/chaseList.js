import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { writeAudit } from '../shared/audit.js';
import { requireStaff } from '../shared/auth.js';
import { blockKeys } from '../shared/blocked.js';
import { billingEmail, queueEmail } from '../shared/emailOutbox.js';
// Who needs a word, and a message ready to send them.
//
// On 2026-10-07 we found 95 of 151 paying members had never scanned in since
// check-in started. Cancellations follow from that, not from anything we send:
// 24 of the 28 who left had never been in once. The members who came twice in
// their first fortnight are the ones still training now.
//
// So this is a list of people worth a personal message, not an automated send.
// Paul messages them from his own phone, which means replies land with him and
// he deals with them himself. Nothing automated could do that half as well.
// A UK mobile in the form WhatsApp wants: no plus, no spaces, country code first.
export function whatsappNumber(raw) {
    const digits = String(raw || '').replace(/[^\d+]/g, '');
    if (!digits)
        return null;
    const national = digits.startsWith('+44') ? digits.slice(3)
        : digits.startsWith('0044') ? digits.slice(4)
            : digits.startsWith('44') && digits.length >= 12 ? digits.slice(2)
                : digits.startsWith('0') ? digits.slice(1)
                    : digits.replace('+', '');
    // Only mobiles. A landline cannot receive WhatsApp, so offering it wastes his time.
    return /^7\d{9}$/.test(national) ? `44${national}` : null;
}
const first = (member) => String(member.get('firstName') || 'there').trim();
// The suggested wording. Paul can change it before sending, but a ready message
// is the difference between chasing 20 people and chasing none.
function suggestion(group, member) {
    const name = first(member);
    switch (group) {
        case 'new_not_been':
            return `Hi ${name}, it's Paul from Ryfields Gym. I noticed you've joined but not scanned in yet. If you have been coming in and just not scanning, no problem at all, but give me a shout so I'm not chasing you. If you've not made it in yet, anything I can do to help you get started? Happy to show you round and get you going on the kit whenever suits.`;
        case 'quiet':
            return `Hi ${name}, Paul from Ryfields Gym here. Not seen you scan in for a few weeks and wanted to check you're alright. If you have been in and just not scanning, that's fine, just let me know and I'll leave you be. Otherwise, if anything is putting you off, tell me and I'll sort it, and if you'd rather pause your membership for a bit that's no problem either.`;
        case 'never_been':
            return `Hi ${name}, it's Paul from Ryfields Gym. Your membership is up and running but we've not had you scan in since we started scanning people at the door. If you have been training and just not scanning, no problem at all, but let me know so I can stop chasing you. If you've not been in, I'd rather you got some use out of it than paid for nothing, so is there anything stopping you? Happy to talk it through, or pause it if the timing's wrong.`;
        case 'card_problem':
            return `Hi ${name}, it's Paul from Ryfields Gym. Your card payment hasn't gone through, which is normally just a card that's expired or been replaced. I can send you a link to put a new one on, takes a minute and you don't need to log in. Want me to send it over?`;
        case 'payment_stuck':
            return `Hi ${name}, Paul from Ryfields Gym here. Your membership payment has bounced a few times now and I wanted to check nothing's up before it goes any further. If you've changed banks or the details need updating, I can get that sorted in a couple of minutes. And if money's a bit tight at the moment, tell me and we'll pause it rather than you having failed payments stacking up.`;
        case 'tidy_up':
            return '';
        case 'unfinished':
            return `Hi ${name}, Paul from Ryfields Gym. You started setting an account up with us but never finished it off. Did you still want to join? Takes about two minutes and I can help you through it.`;
        default:
            return `Hi ${name}, Paul from Ryfields Gym here.`;
    }
}
const LIVE = ['active', 'payment_failed'];
const DAY = 86400000;
export const chaseList = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const db = getFirestore();
    const [members, visits, orders, payments] = await Promise.all([
        db.collection('members').get(),
        db.collection('visits').get(),
        db.collection('shopOrders').get(),
        db.collection('payments').get(),
    ]);
    const lastVisit = new Map();
    const visitCount = new Map();
    for (const visit of visits.docs) {
        const id = String(visit.get('memberId') || '');
        const at = visit.get('checkedInAt')?.toMillis?.() || 0;
        if (!id || !at)
            continue;
        visitCount.set(id, (visitCount.get(id) || 0) + 1);
        if (at > (lastVisit.get(id) || 0))
            lastVisit.set(id, at);
    }
    // Anyone who has bought anything or paid us anything is a customer, not an
    // abandoned signup. Class pass buyers were turning up on the list to chase.
    const spent = new Set();
    for (const order of orders.docs)
        spent.add(String(order.get('memberId') || ''));
    for (const payment of payments.docs)
        spent.add(String(payment.get('memberId') || ''));
    // Two records for the same person, one of them empty, is the other reason
    // somebody shows up as never having joined. Dannii had exactly that.
    const tidy = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const used = (id, credits) => visitCount.has(id) || spent.has(id) || credits > 0;
    const byName = new Map();
    const byMobile = new Map();
    for (const person of members.docs) {
        const fullName = tidy(`${person.get('firstName') || ''} ${person.get('lastName') || ''}`);
        const mobile = whatsappNumber(person.get('phone'));
        if (fullName)
            byName.set(fullName, [...(byName.get(fullName) || []), person.id]);
        if (mobile)
            byMobile.set(mobile, [...(byMobile.get(mobile) || []), person.id]);
    }
    const record = new Map(members.docs.map(person => [person.id, person]));
    const looksLikeADuplicate = (person) => {
        const fullName = tidy(`${person.get('firstName') || ''} ${person.get('lastName') || ''}`);
        const surname = tidy(person.get('lastName'));
        const mobile = whatsappNumber(person.get('phone'));
        const siblings = new Set([...(byName.get(fullName) || []), ...(mobile ? byMobile.get(mobile) || [] : [])]);
        for (const id of siblings) {
            if (id === person.id)
                continue;
            const other = record.get(id);
            if (!other)
                continue;
            // A shared mobile is often a parent's number on a young person's record, so
            // that only counts when the surname matches too.
            const sameName = tidy(`${other.get('firstName') || ''} ${other.get('lastName') || ''}`) === fullName;
            if (!sameName && tidy(other.get('lastName')) !== surname)
                continue;
            if (used(id, Number(other.get('classCredits') || 0)) || other.get('membershipTypeId'))
                return true;
        }
        return false;
    };
    const now = Date.now();
    const rows = [];
    for (const member of members.docs) {
        // A record already merged into another one is nobody's job any more.
        if (member.get('duplicateOfMemberId'))
            continue;
        const status = String(member.get('membershipStatus') || '');
        const joined = member.get('createdAt')?.toMillis?.() || 0;
        const seen = lastVisit.get(member.id) || 0;
        const visited = visitCount.get(member.id) || 0;
        const paying = LIVE.includes(status);
        const bounces = Number(member.get('failedPaymentRun') || 0);
        const lastBounce = member.get('lastFailedPaymentAt')?.toMillis?.() || 0;
        const onCard = String(member.get('paymentProvider') || '') === 'stripe';
        // One recent bounce is usually a retry in progress, and the bank sorts it out
        // without anybody being bothered. Two or more, or one still unresolved after
        // ten days, means it is stuck and worth a word.
        const paymentStuck = status === 'payment_failed' && (bounces >= 2 || onCard || (lastBounce > 0 && lastBounce < now - 10 * DAY));
        let group = null;
        if (paymentStuck)
            group = onCard ? 'card_problem' : 'payment_stuck';
        else if (paying && !visited && joined > now - 56 * DAY)
            group = 'new_not_been';
        else if (paying && !visited)
            group = 'never_been';
        else if (paying && seen && seen < now - 21 * DAY)
            group = 'quiet';
        else if (status === 'none' && !used(member.id, Number(member.get('classCredits') || 0)) && joined < now - 3 * DAY)
            group = looksLikeADuplicate(member) || /\btest\b/i.test(String(member.get('firstName') || '')) ? 'tidy_up' : 'unfinished';
        if (!group)
            continue;
        // Somebody spoken to recently is left alone for a month.
        const chased = member.get('lastChasedAt')?.toMillis?.() || 0;
        if (chased > now - 30 * DAY)
            continue;
        rows.push({
            id: member.id, group,
            name: `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim(),
            memberNumber: String(member.get('memberNumber') || ''),
            status, email: String(member.get('email') || ''),
            whatsapp: whatsappNumber(member.get('phone')),
            phone: String(member.get('phone') || ''),
            joinedOn: joined ? new Date(joined).toISOString().slice(0, 10) : null,
            lastVisitOn: seen ? new Date(seen).toISOString().slice(0, 10) : null,
            visits: visited, bounces,
            lastBounceOn: lastBounce ? new Date(lastBounce).toISOString().slice(0, 10) : null,
            payingSince: paying && joined ? Math.round((now - joined) / DAY) : null,
            isYoungPerson: Boolean(member.get('linkedAdultMemberId')),
            tidyOnly: group === 'tidy_up',
            message: suggestion(group, member),
        });
    }
    // Longest paying for nothing first: that is where the money is going out.
    rows.sort((a, b) => Number(b.payingSince || 0) - Number(a.payingSince || 0));
    return { rows, countedAt: new Date().toISOString() };
});
const chasedSchema = z.object({ memberId: z.string().min(1), note: z.string().trim().max(500).optional(), outcome: z.enum(['messaged', 'spoke_to_them', 'no_answer', 'leave_them']).optional() });
export const markChased = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = chasedSchema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'That is not a valid note.');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const outcome = input.data.outcome || 'messaged';
    await ref.update({
        lastChasedAt: FieldValue.serverTimestamp(),
        lastChaseOutcome: outcome,
        lastChaseNote: input.data.note || null,
        updatedAt: FieldValue.serverTimestamp(),
    });
    // Worth keeping on the record itself, so the next person to look sees it.
    await ref.collection('notes').add({
        body: `Chased about not coming in: ${outcome.replace(/_/g, ' ')}${input.data.note ? `. ${input.data.note}` : ''}`,
        source: 'chase_list', authorUid: request.auth.uid, createdAt: FieldValue.serverTimestamp(),
    });
    await writeAudit(request.auth.uid, 'member.chased', 'member', ref.id, null, { outcome });
    return { ok: true };
});
// Sending the same message as an email, for the ones who are not on WhatsApp.
//
// The app sends it itself rather than opening his mail app, because half the
// point is that he can work down the list on his phone in one go.
const emailSchema = z.object({ memberId: z.string().min(1), message: z.string().trim().min(10).max(2000), subject: z.string().trim().max(200).optional() });
export const sendChaseEmail = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = emailSchema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'That message cannot be sent as it is.');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    // A young person's membership is paid for by the adult on their account, so
    // that is who hears about it.
    const to = billingEmail(member);
    if (!to)
        throw new HttpsError('failed-precondition', 'There is no email address on this account.');
    // The message is written as a WhatsApp message, opening with "Hi Dave,". The
    // email template adds that greeting itself, so it would say it twice.
    const body = input.data.message.replace(/^\s*Hi\b[^,]*,\s*/i, '');
    await queueEmail(db, `chase-${ref.id}-${Date.now()}`, {
        kind: 'urgent_notice', to, firstName: first(member), signoff: 'Paul & Becky',
        variables: { subject: input.data.subject || 'A quick word from Ryfields Gym', message: body },
    });
    await ref.update({
        lastChasedAt: FieldValue.serverTimestamp(), lastChaseOutcome: 'emailed',
        lastChaseNote: null, updatedAt: FieldValue.serverTimestamp(),
    });
    await ref.collection('notes').add({
        body: `Emailed about not coming in or paying: "${body.slice(0, 200)}"`,
        source: 'chase_list', authorUid: request.auth.uid, createdAt: FieldValue.serverTimestamp(),
    });
    await writeAudit(request.auth.uid, 'member.chased.email', 'member', ref.id, null, { to });
    return { ok: true, sentTo: to };
});
// Blocking somebody from coming back, and letting them back in again.
//
// The block is held against their details rather than their record, because a
// new signup with a different email address makes a brand new record.
const blockSchema = z.object({ memberId: z.string().min(1), reason: z.string().trim().min(3).max(500) });
export const blockPerson = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = blockSchema.safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'Say why they are being blocked.');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const keys = blockKeys({
        firstName: member.get('firstName'), lastName: member.get('lastName'),
        dob: member.get('dob'), email: member.get('email'), phone: member.get('phone'),
    });
    if (!keys.emailKey && !keys.phoneKey && !(keys.nameKey && keys.dob))
        throw new HttpsError('failed-precondition', 'We need an email, a mobile number, or a date of birth on their record first, or there is nothing to recognise them by next time.');
    const block = await db.collection('blockedPeople').add({
        firstName: String(member.get('firstName') || ''), lastName: String(member.get('lastName') || ''),
        nameKey: keys.nameKey, dob: keys.dob,
        emails: keys.emailKey ? [keys.emailKey] : [], phones: keys.phoneKey ? [keys.phoneKey] : [],
        memberIds: [ref.id], memberNumbers: [String(member.get('memberNumber') || '')],
        reason: input.data.reason, blockedByUid: request.auth.uid,
        blockedAt: FieldValue.serverTimestamp(), liftedAt: null,
    });
    await ref.update({ blockedFromRejoining: true, blockId: block.id, updatedAt: FieldValue.serverTimestamp() });
    await ref.collection('notes').add({
        body: `Blocked from rejoining: ${input.data.reason}`,
        source: 'block', authorUid: request.auth.uid, createdAt: FieldValue.serverTimestamp(),
    });
    await writeAudit(request.auth.uid, 'member.block', 'member', ref.id, null, { reason: input.data.reason, matchedOn: keys });
    return { ok: true, matchedOn: { email: Boolean(keys.emailKey), mobile: Boolean(keys.phoneKey), nameAndDob: Boolean(keys.nameKey && keys.dob) } };
});
export const unblockPerson = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const input = z.object({ memberId: z.string().min(1) }).safeParse(request.data);
    if (!input.success)
        throw new HttpsError('invalid-argument', 'Which member?');
    const db = getFirestore(), ref = db.collection('members').doc(input.data.memberId);
    const member = await ref.get();
    if (!member.exists)
        throw new HttpsError('not-found', 'Member not found.');
    const blockId = String(member.get('blockId') || '');
    // Lifted rather than deleted, so there is a record that it happened at all.
    if (blockId)
        await db.collection('blockedPeople').doc(blockId).update({ liftedAt: FieldValue.serverTimestamp(), liftedByUid: request.auth.uid });
    await ref.update({ blockedFromRejoining: false, blockId: null, updatedAt: FieldValue.serverTimestamp() });
    await ref.collection('notes').add({ body: 'Block lifted. They can join again.', source: 'block', authorUid: request.auth.uid, createdAt: FieldValue.serverTimestamp() });
    await writeAudit(request.auth.uid, 'member.unblock', 'member', ref.id, null, null);
    return { ok: true };
});
