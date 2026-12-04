import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { requiresGuardian, normaliseGuardianEmail, selectGuardian } from '../domain/teen.js';
import { writeAudit } from '../shared/audit.js';
import { requireStaff } from '../shared/auth.js';
import { assertNotBlocked } from '../shared/blocked.js';
import { titleCaseName } from '../shared/text.js';
// Signing someone up when they are standing in front of you.
//
// The member record is created here, with everything a self sign-up collects: contact
// details, next of kin, the health questions and their agreement to the terms. It has
// no app login yet. Staff then take the first month by card and set the Direct Debit
// up (the same calls the app uses), and the member can make their own login later with
// the same email and name, which links to this record by itself.
const parq = z.object({ q1: z.boolean(), q2: z.boolean(), q3: z.boolean(), q4: z.boolean(), q5: z.boolean(), q6: z.boolean(), q7: z.boolean() });
const schema = z.object({
    firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80),
    email: z.string().trim().email().max(200).optional().or(z.literal('')),
    phone: z.string().trim().min(1).max(40), dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    addressLine: z.string().trim().min(1).max(200), postcode: z.string().trim().min(1).max(12),
    membershipTypeId: z.string().min(1).max(80),
    nextOfKin: z.object({ name: z.string().trim().min(1).max(120), relationship: z.string().trim().min(1).max(60), phone: z.string().trim().min(1).max(40) }),
    parq, medicalDetails: z.string().trim().max(1000).optional(),
    adultEmail: z.string().trim().max(200).optional().or(z.literal('')),
    termsAccepted: z.literal(true), marketingConsent: z.boolean(),
});
export const signUpInPerson = onCall({ enforceAppCheck: true }, async (request) => {
    requireStaff(request);
    const parsed = schema.safeParse(request.data);
    if (!parsed.success)
        throw new HttpsError('invalid-argument', 'Please fill in every required detail, including the date of birth and the terms tick box.');
    const d = parsed.data, db = getFirestore();
    const type = await db.collection('membershipTypes').doc(d.membershipTypeId).get();
    if (!type.exists || type.get('active') === false)
        throw new HttpsError('failed-precondition', 'That membership is not available.');
    if (String(type.get('billingInterval') || 'monthly') !== 'monthly')
        throw new HttpsError('failed-precondition', 'Only monthly memberships can be signed up this way.');
    const firstName = titleCaseName(d.firstName), lastName = titleCaseName(d.lastName);
    await assertNotBlocked(db, { firstName, lastName, dob: d.dob, email: d.email || '', phone: d.phone }, 'start a membership');
    const teen = requiresGuardian(d.membershipTypeId, type.get('requiresAdult') === true);
    let linkedAdultMemberId = null, guardianEmail = null, email = (d.email || '').toLowerCase();
    if (teen) {
        const age = Math.floor((Date.now() - new Date(d.dob).getTime()) / 31557600000);
        // Family (Dec 2026) is for anyone 13+ living with the adult; Teen stays 13 to 17.
        const family = d.membershipTypeId === 'family' || d.membershipTypeId === 'family_plus';
        const months = (() => { const b = new Date(`${d.dob}T00:00:00Z`), n = new Date(); return (n.getUTCFullYear() - b.getUTCFullYear()) * 12 + n.getUTCMonth() - b.getUTCMonth() - (n.getUTCDate() < b.getUTCDate() ? 1 : 0); })();
        if (family ? months < 150 : (!Number.isFinite(age) || age < 13 || age > 17))
            throw new HttpsError('invalid-argument', family ? 'Family members need to be 12 and a half or over.' : 'A teen membership is for 13 to 17 year olds.');
        const adultEmail = normaliseGuardianEmail(d.adultEmail);
        if (!adultEmail)
            throw new HttpsError('failed-precondition', 'This membership sits under a paying adult member. Enter that adult’s email.');
        const candidates = await db.collection('members').where('email', '==', adultEmail).limit(10).get();
        const adult = selectGuardian(candidates.docs.map(doc => ({ id: doc.id, membershipTypeId: doc.get('membershipTypeId'), membershipStatus: doc.get('membershipStatus') })));
        if (!adult)
            throw new HttpsError('failed-precondition', 'No active adult member has that email. Sign the adult up first.');
        linkedAdultMemberId = adult.id;
        guardianEmail = adultEmail;
        if (!email)
            email = adultEmail;
    }
    else {
        if (!email)
            throw new HttpsError('invalid-argument', 'An email address is needed so they can log in to the app later.');
        const existing = await db.collection('members').where('email', '==', email).limit(10).get();
        const clash = existing.docs.find(doc => !['cancelled', 'none'].includes(String(doc.get('membershipStatus') || '')) || doc.get('authUid'));
        if (clash)
            throw new HttpsError('already-exists', `${clash.get('firstName')} ${clash.get('lastName')} (${clash.get('memberNumber')}) already has an account with that email. Open them under Members instead.`);
    }
    const medicalFlag = Object.values(d.parq).some(Boolean);
    const ref = db.collection('members').doc(), counterRef = db.collection('counters').doc('members');
    let memberNumber = '';
    await db.runTransaction(async (transaction) => {
        const counter = await transaction.get(counterRef), next = Number(counter.get('next') || 1000) + 1;
        memberNumber = `RYF-${next}`;
        transaction.set(counterRef, { next }, { merge: true });
        transaction.create(ref, {
            memberNumber, firstName, lastName, email, phone: d.phone, dob: d.dob, addressLine: d.addressLine, postcode: d.postcode,
            membershipTypeId: d.membershipTypeId, membershipTypeName: type.get('name') || d.membershipTypeId, membershipStatus: 'pending_payment',
            nextOfKin: d.nextOfKin, parq: d.parq, medicalFlag, medicalDetails: medicalFlag ? (d.medicalDetails || '') : '',
            marketingConsent: d.marketingConsent, termsAcceptedAt: FieldValue.serverTimestamp(), termsAcceptedInPerson: true,
            source: 'staff_signup', classCredits: 0,
            // Entered by staff while the member was present, so it needs no second look.
            staffChecked: true, staffCheckedAt: FieldValue.serverTimestamp(), staffCheckedBy: request.auth.uid, needsReview: false, reviewReason: null,
            ...(linkedAdultMemberId ? { linkedAdultMemberId, guardianEmail } : {}),
            searchTokens: [firstName.toLowerCase(), lastName.toLowerCase(), email, memberNumber.toLowerCase()].filter(Boolean),
            createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        });
    });
    await writeAudit(request.auth.uid, 'member.sign_up_in_person', 'member', ref.id, null, { memberNumber, membershipTypeId: d.membershipTypeId, teen });
    return { memberId: ref.id, memberNumber, firstName, lastName, email };
});
