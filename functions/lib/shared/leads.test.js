import { describe, expect, it } from 'vitest';
import { parseMetaFields, ukMobile } from './leads.js';
describe('ukMobile', () => {
    it('accepts the usual ways of writing a UK mobile', () => {
        expect(ukMobile('07309 959666')).toBe('447309959666');
        expect(ukMobile('+44 7309 959666')).toBe('447309959666');
        expect(ukMobile('447309959666')).toBe('447309959666');
    });
    it('rejects landlines and rubbish', () => {
        expect(ukMobile('01925 123456')).toBeNull();
        expect(ukMobile('')).toBeNull();
    });
});
describe('parseMetaFields', () => {
    it('reads a Facebook form with a full name and a goal question', () => {
        const lead = parseMetaFields([
            { name: 'full_name', values: ['jane SMITH-jones'] },
            { name: 'phone_number', values: ['+447309959666'] },
            { name: 'email', values: ['Jane@Example.com'] },
            { name: "what's_your_main_goal?", values: ['lose_weight'] },
        ]);
        expect(lead).toEqual({ firstName: 'Jane', lastName: 'Smith-Jones', email: 'jane@example.com', phone: '+447309959666', goal: 'lose weight' });
    });
    it('copes with separate first and last name fields and missing answers', () => {
        const lead = parseMetaFields([{ name: 'first_name', values: ['sam'] }, { name: 'last_name', values: [] }]);
        expect(lead.firstName).toBe('Sam');
        expect(lead.lastName).toBe('');
        expect(lead.phone).toBe('');
    });
});
