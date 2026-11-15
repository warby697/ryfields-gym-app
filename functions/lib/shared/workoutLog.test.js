import { describe, expect, it } from 'vitest';
import { cleanSets, londonDate } from './workoutLog.js';
describe('cleanSets', () => {
    it('keeps the order and drops empty sets from the end', () => {
        expect(cleanSets([{ weight: 20, reps: 15 }, { weight: null, reps: 10 }, {}, { weight: null, reps: null }])).toEqual([{ weight: 20, reps: 15 }, { weight: null, reps: 10 }]);
    });
    it('keeps an empty set that sits between filled ones', () => {
        expect(cleanSets([{ weight: 10, reps: 12 }, {}, { weight: 12, reps: 8 }])).toHaveLength(3);
    });
    it('rounds weights to the nearest quarter kilo and reps to whole numbers', () => {
        expect(cleanSets([{ weight: 12.6, reps: 9.4 }])).toEqual([{ weight: 12.5, reps: 9 }]);
    });
});
describe('londonDate', () => {
    it('uses the date in London, not UTC', () => {
        expect(londonDate(Date.UTC(2026, 5, 30, 23, 30))).toBe('2026-07-01');
        expect(londonDate(Date.UTC(2026, 10, 15, 23, 30))).toBe('2026-11-15');
    });
});
