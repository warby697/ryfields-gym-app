import { FieldValue } from 'firebase-admin/firestore';
const clean = (v) => String(v ?? '').trim().toLowerCase();
export async function matchMemberForCustomer(db, customer) {
    const email = clean(customer.email);
    if (!email)
        return { member: null, how: null, candidates: 0 };
    const seen = new Map();
    for (const probe of new Set([email, String(customer.email ?? '').trim()])) {
        for (const d of (await db.collection('members').where('email', '==', probe).get()).docs)
            seen.set(d.id, d);
    }
    // Never steal a member who is already linked to a different GoCardless customer.
    const free = [...seen.values()].filter(d => !d.get('gocardlessCustomerId') || d.get('gocardlessCustomerId') === customer.id);
    if (free.length === 1)
        return { member: free[0], how: 'email', candidates: 1 };
    if (free.length > 1) {
        const given = clean(customer.given_name), family = clean(customer.family_name);
        const named = free.filter(d => clean(d.get('firstName')) === given && clean(d.get('lastName')) === family);
        if (named.length === 1)
            return { member: named[0], how: 'email+name', candidates: free.length };
    }
    return { member: null, how: null, candidates: free.length };
}
export async function linkMemberToCustomer(member, customerId, how) {
    if (member.get('gocardlessCustomerId') === customerId)
        return;
    await member.ref.update({
        gocardlessCustomerId: customerId, paymentProvider: 'gocardless', gcLinkedBy: how, gcLinkedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
}
