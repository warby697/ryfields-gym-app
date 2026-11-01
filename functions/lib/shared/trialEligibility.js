import { timingSafeEqual } from 'node:crypto';
export async function leadTrialEligibility(db, email, leadRef) {
    if (leadRef) {
        const [id, token] = leadRef.split('.');
        if (id && token) {
            const lead = await db.collection('leads').doc(id).get();
            const stored = String(lead.get('unsubscribeToken') || '');
            const a = Buffer.from(stored), b = Buffer.from(token);
            if (lead.exists && stored && a.length === b.length && timingSafeEqual(a, b))
                return { trialEligible: true, trialLeadId: lead.id };
        }
    }
    const clean = email.trim().toLowerCase();
    if (clean) {
        const byEmail = await db.collection('leads').where('email', '==', clean).limit(1).get();
        if (!byEmail.empty)
            return { trialEligible: true, trialLeadId: byEmail.docs[0].id };
    }
    return {};
}
export const leadJoinRef = (id, token) => `${id}.${String(token || '')}`;
