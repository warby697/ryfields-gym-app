import { describe, expect, it } from 'vitest';
import { dropInProblem } from './dropIn.js';
describe('drop-in classes from the website', () => {
    const now = Date.parse('2026-12-08T12:00:00Z'), later = now + 6 * 3600000;
    it('sells a place on a normal upcoming class with room', () => {
        expect(dropInProblem({ status: 'scheduled', startsAt: later, capacity: 20, booked: 5 }, now)).toBeNull();
    });
    it('refuses full, cancelled, started and ticketed classes', () => {
        expect(dropInProblem({ status: 'scheduled', startsAt: later, capacity: 20, booked: 20 }, now)).toMatch(/full/);
        expect(dropInProblem({ status: 'cancelled', startsAt: later, capacity: 20, booked: 0 }, now)).toMatch(/not running/);
        expect(dropInProblem({ status: 'scheduled', startsAt: now - 60000, capacity: 20, booked: 0 }, now)).toMatch(/started/);
        expect(dropInProblem({ status: 'scheduled', creditExempt: true, startsAt: later, capacity: 20, booked: 0 }, now)).toMatch(/ticketed/);
    });
});
