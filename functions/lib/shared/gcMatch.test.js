import { describe, expect, it } from 'vitest';
import { matchMemberForCustomer } from './gcMatch.js';
const fakeDb = (docs) => ({
    collection: () => ({ where: (_f, _o, v) => ({ get: async () => ({ docs: docs.filter(d => d.data.email === v).map(d => ({ id: d.id, get: (k) => d.data[k] })) }) }) }),
});
describe('matching a GoCardless customer to a member', () => {
    const members = [
        { id: 'a', data: { email: 'tyler@example.com', firstName: 'Tyler', lastName: 'Ward' } },
        { id: 'b', data: { email: 'shared@example.com', firstName: 'Sam', lastName: 'Hill' } },
        { id: 'c', data: { email: 'shared@example.com', firstName: 'Ann', lastName: 'Hill' } },
        { id: 'd', data: { email: 'taken@example.com', firstName: 'Zed', lastName: 'Zee', gocardlessCustomerId: 'CU_OTHER' } },
    ];
    it('links on a single email match, ignoring case and spaces', async () => {
        const r = await matchMemberForCustomer(fakeDb(members), { id: 'CU1', email: ' Tyler@Example.com ' });
        expect(r.member?.id).toBe('a');
        expect(r.how).toBe('email');
    });
    it('uses the name when the email is shared', async () => {
        const r = await matchMemberForCustomer(fakeDb(members), { id: 'CU2', email: 'shared@example.com', given_name: 'Ann', family_name: 'Hill' });
        expect(r.member?.id).toBe('c');
        expect(r.how).toBe('email+name');
    });
    it('does not guess when a shared email has no matching name', async () => {
        const r = await matchMemberForCustomer(fakeDb(members), { id: 'CU3', email: 'shared@example.com', given_name: 'Bob', family_name: 'Hill' });
        expect(r.member).toBeNull();
    });
    it('never takes a member already linked to a different customer', async () => {
        const r = await matchMemberForCustomer(fakeDb(members), { id: 'CU4', email: 'taken@example.com' });
        expect(r.member).toBeNull();
    });
    it('does nothing without an email', async () => {
        expect((await matchMemberForCustomer(fakeDb(members), { id: 'CU5' })).member).toBeNull();
    });
});
