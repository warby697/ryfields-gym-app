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
        expect(lead).toEqual({ firstName: 'Jane', lastName: 'Smith-Jones', email: 'jane@example.com', phone: '+447309959666', goal: 'lose weight', keenness: '', bestTime: '', area: '', nearby: null });
    });
    it('copes with separate first and last name fields and missing answers', () => {
        const lead = parseMetaFields([{ name: 'first_name', values: ['sam'] }, { name: 'last_name', values: [] }]);
        expect(lead.firstName).toBe('Sam');
        expect(lead.lastName).toBe('');
        expect(lead.phone).toBe('');
    });
});
import { keenFromAnswer } from './leads.js';
describe('how keen and best time to call', () => {
    it('reads the three suggested answers', () => {
        expect(keenFromAnswer("Very keen, I'd like to start this week")).toBe('hot');
        expect(keenFromAnswer('Keen, within the next month')).toBe('warm');
        expect(keenFromAnswer('Just having a look')).toBe('cold');
    });
    it('copes with Meta turning the answer into underscores, and with anything unexpected', () => {
        expect(keenFromAnswer('very_keen,_id_like_to_start_this_week')).toBe('hot');
        expect(keenFromAnswer('')).toBe('');
        expect(keenFromAnswer('purple')).toBe('');
    });
    it('keeps both out of the goal when they come from the form', () => {
        const lead = parseMetaFields([
            { name: 'full_name', values: ['Pat Lee'] },
            { name: 'phone_number', values: ['+447700900123'] },
            { name: 'email', values: ['pat@example.com'] },
            { name: 'what_would_you_most_like_from_a_gym?', values: ['Somewhere quiet to train'] },
            { name: 'how_keen_are_you_to_get_started?', values: ['Very keen, I\'d like to start this week'] },
            { name: "when's_the_best_time_to_call_you?", values: ['Morning'] },
        ]);
        expect(lead.goal).toBe('Somewhere quiet to train');
        expect(lead.keenness).toBe('hot');
        expect(lead.bestTime).toBe('Morning');
    });
    it('leaves them blank when the form does not ask', () => {
        const lead = parseMetaFields([{ name: 'first_name', values: ['Sam'] }, { name: 'email', values: ['s@example.com'] }]);
        expect(lead.keenness).toBe('');
        expect(lead.bestTime).toBe('');
    });
});
