import { describe, expect, it } from 'vitest';
import { parseDelimited, parseLeadFile } from './leadImport.js';
const comma = [
    'id,created_time,ad_name,campaign_name,form_name,what_s_your_main_goal?,full_name,phone_number,email',
    'l:1234567890,2026-10-30T14:03:44+00:00,Gym floor video,"Gym – New Members",Free Pass,lose_weight,jane SMITH,p:+447700900123,Jane@Example.com',
    'l:1234567891,30/10/2026 09:15,Classes,"Gym – New Members",Free Pass,"build_strength",Sam Jones,p:07700 900456,',
    'l:1234567892,2026-10-29T10:00:00+00:00,Classes,Camp,Free Pass,get_fitter,,p:07700 900789,nobody@example.com',
].join('\n');
describe('parseLeadFile', () => {
    it('reads a comma separated Meta export', () => {
        const { leads, skipped } = parseLeadFile(comma);
        expect(skipped).toBe(1);
        expect(leads).toHaveLength(2);
        expect(leads[0]).toMatchObject({ firstName: 'Jane', lastName: 'Smith', email: 'jane@example.com', phone: '+447700900123', goal: 'lose weight', metaLeadId: '1234567890', campaign: 'Gym – New Members', adName: 'Gym floor video', formName: 'Free Pass' });
        expect(leads[0].createdAtMs).toBe(Date.parse('2026-10-30T14:03:44+00:00'));
        expect(leads[1]).toMatchObject({ firstName: 'Sam', email: '', phone: '07700 900456', goal: 'build strength' });
        expect(leads[1].createdAtMs).toBe(Date.UTC(2026, 9, 30, 9, 15));
    });
    it('reads a tab separated file', () => {
        const tabs = 'created_time\tfirst_name\tlast_name\temail\tphone_number\n2026-10-30T10:00:00+00:00\tali\tkhan\tali@example.com\t+447700900111';
        const { leads } = parseLeadFile(tabs);
        expect(leads).toHaveLength(1);
        expect(leads[0]).toMatchObject({ firstName: 'Ali', lastName: 'Khan', email: 'ali@example.com', phone: '+447700900111' });
    });
    it('copes with line breaks and quotes inside a field', () => {
        const rows = parseDelimited('a,b\n"line one\nline two","say ""hi"""\n');
        expect(rows).toEqual([['a', 'b'], ['line one\nline two', 'say "hi"']]);
    });
    it('leaves the date empty when it is missing or in the future', () => {
        const future = new Date(Date.now() + 10 * 864e5).toISOString();
        const { leads } = parseLeadFile(`full_name,email,created_time\nPat Lee,pat@example.com,\nKim Fox,kim@example.com,${future}`);
        expect(leads.map(lead => lead.createdAtMs)).toEqual([null, null]);
    });
    it('says so when the file is empty or has no contact column', () => {
        expect(parseLeadFile('').problem).toBeTruthy();
        expect(parseLeadFile('first_name,city\nSam,Warrington').problem).toContain('email or phone');
    });
});
describe('how keen and best time to call, in a spreadsheet', () => {
    it('reads both columns and keeps them out of the goal', () => {
        const file = [
            'id,created_time,full_name,phone_number,email,what_would_you_most_like_from_a_gym?,how_keen_are_you_to_get_started?,when\'s_the_best_time_to_call_you?',
            'l:555,2026-11-01T10:00:00+00:00,Pat Lee,p:07700 900123,pat@example.com,Somewhere quiet to train,"Keen, within the next month",Afternoon',
        ].join('\n');
        const { leads } = parseLeadFile(file);
        expect(leads[0]).toMatchObject({ goal: 'Somewhere quiet to train', keenness: 'warm', bestTime: 'Afternoon' });
    });
});
