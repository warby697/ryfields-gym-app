import { describe, expect, it } from 'vitest';
import { ageOn, joinOfferFrom, londonMoment, upcomingVisitSlots } from './joinOffer.js';
import { retentionActions } from './retention.js';
import { nearbyFromAnswer, parseMetaFields } from './leads.js';
const DAY = 86400000;
describe('look-round slots', () => {
    it('turns London times into the right moment in winter and summer', () => {
        expect(new Date(londonMoment('2026-12-08', '18:30')).toISOString()).toBe('2026-12-08T18:30:00.000Z');
        expect(new Date(londonMoment('2027-06-08', '18:30')).toISOString()).toBe('2027-06-08T17:30:00.000Z');
    });
    it('lists the next Tuesday and Saturday times, skipping anything within three hours', () => {
        const offer = joinOfferFrom({});
        const now = Date.parse('2026-12-08T16:00:00Z'); // Tuesday 4pm: that morning's 10am has gone
        const slots = upcomingVisitSlots(offer, now).map(at => new Date(at).toISOString());
        expect(slots[0]).toBe('2026-12-12T10:00:00.000Z');
        expect(slots[1]).toBe('2026-12-15T10:00:00.000Z');
        expect(slots.length).toBe(6);
    });
    it('falls back to defaults for anything missing or broken', () => {
        const offer = joinOfferFrom({ visitSlots: [{ day: 9, time: 'x' }], target: -1, depositMinor: 5 });
        expect(offer.visitSlots.length).toBe(2);
        expect(offer.target).toBe(200);
        expect(offer.depositMinor).toBe(500);
    });
});
describe('age', () => {
    it('counts whole years', () => {
        const now = Date.parse('2026-12-03T12:00:00Z');
        expect(ageOn('2008-12-03', now)).toBe(18);
        expect(ageOn('2008-12-04', now)).toBe(17);
    });
});
describe('where they live', () => {
    it('reads the area answer', () => {
        expect(nearbyFromAnswer('Orford / WA2')).toBe(true);
        expect(nearbyFromAnswer('further_away')).toBe(false);
        expect(parseMetaFields([{ name: 'full_name', values: ['sam lee'] }, { name: 'where_do_you_live?', values: ['elsewhere_in_warrington'] }, { name: 'how_soon_do_you_want_to_start?', values: ['this_week'] }]))
            .toMatchObject({ firstName: 'Sam', area: 'elsewhere in warrington', nearby: true, keenness: 'hot', goal: '' });
    });
});
describe('retention', () => {
    const now = Date.parse('2026-12-03T10:00:00Z');
    const member = (id, createdDaysAgo = 200) => ({ id, createdAt: now - createdDaysAgo * DAY, optedOutOfNudges: false, skip: false });
    it('checks in once on someone who was coming and has gone quiet', () => {
        const visits = new Map([['a', [now - 40 * DAY, now - 20 * DAY]]]);
        const actions = retentionActions([member('a')], visits, now);
        expect(actions).toEqual([expect.objectContaining({ kind: 'gone_quiet', key: `gone-quiet-a-${now - 20 * DAY}` })]);
    });
    it('leaves people who never came, and people long gone, to Paul', () => {
        const visits = new Map([['b', [now - 90 * DAY, now - 60 * DAY]]]);
        expect(retentionActions([member('a'), member('b')], visits, now)).toEqual([]);
    });
    it('celebrates a milestone the day after reaching it, once', () => {
        const nine = Array.from({ length: 9 }, (_, i) => now - (20 - i) * DAY);
        expect(retentionActions([member('a')], new Map([['a', [...nine, now - 3600000]]]), now).map(a => a.kind)).toEqual(['visit_milestone']);
        expect(retentionActions([member('a')], new Map([['a', [...nine, now - 3 * DAY]]]), now)).toEqual([]);
    });
    it('asks a new member how it is going after a month, if they have been coming', () => {
        expect(retentionActions([member('a', 30)], new Map([['a', [now - 2 * DAY]]]), now).map(a => a.kind)).toEqual(['month_one_checkin']);
    });
    it('skips teens and anyone switched off', () => {
        const visits = new Map([['a', [now - 40 * DAY, now - 20 * DAY]]]);
        expect(retentionActions([{ ...member('a'), skip: true }], visits, now)).toEqual([]);
    });
});
import { keenFromAnswer } from './leads.js';
describe('December form: how soon do you want to start?', () => {
    it('reads the three answers', () => {
        expect(keenFromAnswer('Right now')).toBe('hot');
        expect(keenFromAnswer('New Year')).toBe('warm');
        expect(keenFromAnswer('Just looking')).toBe('cold');
    });
});
