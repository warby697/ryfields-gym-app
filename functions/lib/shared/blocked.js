import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { queueEmail } from './emailOutbox.js';
const name = (first, last) => `${String(first || '').trim()} ${String(last || '').trim()}`
    .trim().toLowerCase().replace(/\s+/g, ' ');
const email = (value) => String(value || '').trim().toLowerCase();
// Any way a UK mobile might be written, reduced to one form.
const phone = (value) => {
    const digits = String(value || '').replace(/[^\d+]/g, '');
    if (!digits)
        return '';
    const national = digits.startsWith('+44') ? digits.slice(3)
        : digits.startsWith('0044') ? digits.slice(4)
            : digits.startsWith('44') && digits.length >= 12 ? digits.slice(2)
                : digits.startsWith('0') ? digits.slice(1) : digits.replace('+', '');
    return national ? `44${national}` : '';
};
export const blockKeys = (person) => ({
    nameKey: name(person.firstName, person.lastName),
    dob: String(person.dob || '').slice(0, 10),
    emailKey: email(person.email),
    phoneKey: phone(person.phone),
});
export async function findBlock(db, person) {
    const keys = blockKeys(person);
    // A small list, read in one go, so one person's details cannot be split across
    // several awkward queries.
    const all = await db.collection('blockedPeople').get();
    for (const doc of all.docs) {
        if (doc.get('liftedAt'))
            continue;
        const emails = (doc.get('emails') || []).map(email);
        const phones = (doc.get('phones') || []).map(phone);
        const sameEmail = Boolean(keys.emailKey) && emails.includes(keys.emailKey);
        const samePhone = Boolean(keys.phoneKey) && phones.includes(keys.phoneKey);
        const samePerson = Boolean(keys.nameKey) && Boolean(keys.dob)
            && String(doc.get('nameKey') || '') === keys.nameKey && String(doc.get('dob') || '') === keys.dob;
        if (sameEmail || samePhone || samePerson)
            return {
                id: doc.id, reason: String(doc.get('reason') || ''),
                firstName: String(doc.get('firstName') || ''), lastName: String(doc.get('lastName') || ''),
            };
    }
    return null;
}
// What the member sees. No accusation and no detail, because the point is to get
// them talking to Paul rather than arguing with an app.
const TOLD_TO_ASK = 'We can’t set that up online. Please have a word with Paul or Becky at the gym and we’ll sort it out with you.';
export async function assertNotBlocked(db, person, attemptedTo) {
    const block = await findBlock(db, person);
    if (!block)
        return;
    const ref = db.collection('blockedPeople').doc(block.id);
    await ref.collection('attempts').add({
        attemptedTo, usedEmail: email(person.email) || null, usedPhone: phone(person.phone) || null,
        at: FieldValue.serverTimestamp(),
    });
    await ref.update({ lastAttemptAt: FieldValue.serverTimestamp(), lastAttemptWas: attemptedTo });
    // Tell Paul while they are still standing there. One alert an hour is plenty.
    const staffTo = process.env.ADMIN_EMAIL || '';
    const hour = new Date().toISOString().slice(0, 13);
    if (staffTo)
        await queueEmail(db, `blocked-attempt-${block.id}-${hour}`, {
            kind: 'urgent_notice', to: staffTo, firstName: 'Paul', signoff: 'Ryfields Gym app',
            variables: {
                subject: `${block.firstName} ${block.lastName} has just tried to ${attemptedTo}`,
                message: `${block.firstName} ${block.lastName} is on the blocked list and has just tried to ${attemptedTo}.`
                    + `\n\nWhy they are blocked: ${block.reason || 'no reason recorded'}.`
                    + `\n\nThey were told to speak to you or Becky at the gym, so they may well be there now.`,
            },
        });
    throw new HttpsError('permission-denied', TOLD_TO_ASK);
}
export const blockedMessage = TOLD_TO_ASK;
export const dbForBlocks = () => getFirestore();
