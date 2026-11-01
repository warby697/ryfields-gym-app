import { describe, expect, it } from 'vitest';
import { callOutcomeUpdate, isDue, londonDayStart, MAX_NO_ANSWERS } from './leadCalls.js';
const NOW = Date.UTC(2026, 10, 10, 14, 30); // Tuesday 10 Nov 2026, 14:30 in London
const lead = (status = 'new', callAttempts = 0) => ({ status, callAttempts });
describe('after a call', () => {
    it('no answer means try again tomorrow, and leaves them as a new lead so the emails carry on', () => {
        const update = callOutcomeUpdate(lead(), 'no_answer', 1, NOW);
        expect(update.status).toBeUndefined();
        expect(update.nextCallAt).toBe(londonDayStart(NOW, 1));
        expect(update.callAttempts).toBe(1);
    });
    it('gives up after three tries with no answer', () => {
        const update = callOutcomeUpdate(lead('new', MAX_NO_ANSWERS - 1), 'no_answer', 1, NOW);
        expect(update.status).toBe('lost');
        expect(update.nextCallAt).toBeNull();
    });
    it('a callback marks them contacted and sets the day', () => {
        expect(callOutcomeUpdate(lead(), 'callback', 3, NOW)).toMatchObject({ status: 'contacted', nextCallAt: londonDayStart(NOW, 3), callAttempts: 0 });
    });
    it('a booked visit and a free week are both followed up a few days later', () => {
        expect(callOutcomeUpdate(lead(), 'booked', 1, NOW)).toMatchObject({ status: 'booked', nextCallAt: londonDayStart(NOW, 2) });
        expect(callOutcomeUpdate(lead(), 'starting_trial', 1, NOW)).toMatchObject({ status: 'contacted', nextCallAt: londonDayStart(NOW, 3) });
    });
    it('not interested closes the lead and takes it off the list', () => {
        expect(callOutcomeUpdate(lead(), 'not_interested', 1, NOW)).toMatchObject({ status: 'lost', nextCallAt: null });
    });
    it('someone on their free week stays on trial whatever is said', () => {
        for (const outcome of ['callback', 'booked', 'starting_trial'])
            expect(callOutcomeUpdate(lead('trial'), outcome, 1, NOW).status).toBe('trial');
    });
});
describe('who is due', () => {
    const base = { status: 'new', optedOut: false, nextCallAt: NOW - 1000 };
    it('is anyone open whose time has come', () => {
        expect(isDue(base, NOW)).toBe(true);
        expect(isDue({ ...base, status: 'trial' }, NOW)).toBe(true);
    });
    it('is not someone whose time has not come, or who is finished, or who asked us to stop', () => {
        expect(isDue({ ...base, nextCallAt: NOW + 1000 }, NOW)).toBe(false);
        expect(isDue({ ...base, nextCallAt: null }, NOW)).toBe(false);
        for (const status of ['joined', 'lost'])
            expect(isDue({ ...base, status }, NOW)).toBe(false);
        expect(isDue({ ...base, optedOut: true }, NOW)).toBe(false);
    });
});
describe('a callback day', () => {
    it('starts at midnight London time on the right day', () => {
        expect(new Date(londonDayStart(NOW, 1)).toISOString()).toBe('2026-11-11T00:00:00.000Z');
        expect(new Date(londonDayStart(NOW, 7)).toISOString()).toBe('2026-11-17T00:00:00.000Z');
    });
});
