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
import { addExercise, progressSince, removeExercise, planForDay, swapExercise } from './workoutLog.js';
const plan = { name: 'x', days: [{ day: 'Monday', title: 'Shoulders', exercises: ['Front raise', 'Face pulls'] }] };
describe('swapExercise', () => {
    it('replaces the exercise in the same place and remembers the original', () => {
        const next = swapExercise(plan, 'Monday', 'Front raise', 'Arnold press');
        expect(next.days[0].exercises).toEqual(['Arnold press', 'Face pulls']);
        expect(next.days[0].swaps).toEqual([{ now: 'Arnold press', was: 'Front raise' }]);
        expect(plan.days[0].exercises).toEqual(['Front raise', 'Face pulls']);
    });
    it('keeps pointing at the first original when swapped twice, and puts it back', () => {
        const once = swapExercise(plan, 'Monday', 'Front raise', 'Arnold press');
        const twice = swapExercise(once, 'Monday', 'Arnold press', 'Upright row');
        expect(twice.days[0].swaps).toEqual([{ now: 'Upright row', was: 'Front raise' }]);
        const back = swapExercise(twice, 'Monday', 'Upright row', 'front raise');
        expect(back.days[0].exercises).toEqual(['Front raise', 'Face pulls']);
        expect(back.days[0].swaps).toEqual([]);
    });
    it('refuses blanks, duplicates and unknown exercises', () => {
        expect(() => swapExercise(plan, 'Monday', 'Front raise', '  ')).toThrow();
        expect(() => swapExercise(plan, 'Monday', 'Front raise', 'face pulls')).toThrow();
        expect(() => swapExercise(plan, 'Monday', 'Nothing', 'Curl')).toThrow();
        expect(() => swapExercise(plan, 'Friday', 'Front raise', 'Curl')).toThrow();
    });
});
describe('progressSince', () => {
    it('is up for a heavier top set, or more reps at the same weight', () => {
        expect(progressSince([{ weight: 30, reps: 10 }], [{ weight: 35, reps: 8 }])).toBe('up');
        expect(progressSince([{ weight: 30, reps: 10 }], [{ weight: 30, reps: 12 }])).toBe('up');
    });
    it('is same or down otherwise, and null with nothing to compare', () => {
        expect(progressSince([{ weight: 30, reps: 10 }], [{ weight: 30, reps: 10 }])).toBe('same');
        expect(progressSince([{ weight: 30, reps: 10 }], [{ weight: 25, reps: 12 }])).toBe('down');
        expect(progressSince([], [{ weight: 30, reps: 10 }])).toBeNull();
    });
});
describe('addExercise and removeAddedExercise', () => {
    it('adds to the end and can take it off again', () => {
        const added = addExercise(plan, 'Monday', 'Shrugs');
        expect(added.days[0].exercises).toEqual(['Front raise', 'Face pulls', 'Shrugs']);
        expect(added.days[0].added).toEqual(['Shrugs']);
        expect(removeExercise(added, 'Monday', 'Shrugs').days[0].exercises).toEqual(['Front raise', 'Face pulls']);
    });
    it('refuses duplicates and blanks', () => {
        expect(() => addExercise(plan, 'Monday', 'face pulls')).toThrow();
        expect(() => addExercise(plan, 'Monday', ' ')).toThrow();
    });
    it('keeps a swapped added exercise as an added one', () => {
        const added = addExercise(plan, 'Monday', 'Shrugs');
        const swapped = swapExercise(added, 'Monday', 'Shrugs', 'Farmer walk');
        expect(swapped.days[0].added).toEqual(['Farmer walk']);
        expect(swapped.days[0].swaps).toEqual([]);
    });
});
import { moveExercise } from './workoutLog.js';
describe('moveExercise', () => {
    it('moves an exercise up or down one place', () => {
        expect(moveExercise(plan, 'Monday', 'Face pulls', 'up').days[0].exercises).toEqual(['Face pulls', 'Front raise']);
        expect(moveExercise(plan, 'Monday', 'Front raise', 'down').days[0].exercises).toEqual(['Face pulls', 'Front raise']);
    });
    it('refuses to move past either end', () => {
        expect(() => moveExercise(plan, 'Monday', 'Front raise', 'up')).toThrow();
        expect(() => moveExercise(plan, 'Monday', 'Face pulls', 'down')).toThrow();
    });
});
describe('removeExercise and putting it back', () => {
    it('removes any exercise, and add puts it back in its old place', () => {
        const gone = removeExercise(plan, 'Monday', 'Front raise');
        expect(gone.days[0].exercises).toEqual(['Face pulls']);
        expect(addExercise(gone, 'Monday', 'Front raise', 0).days[0].exercises).toEqual(['Front raise', 'Face pulls']);
    });
    it('forgets a swap link when the swapped exercise is removed', () => {
        const swapped = swapExercise(plan, 'Monday', 'Front raise', 'Arnold press');
        expect(removeExercise(swapped, 'Monday', 'Arnold press').days[0].swaps).toEqual([]);
    });
    it('refuses to remove something that is not there', () => {
        expect(() => removeExercise(plan, 'Monday', 'Nothing')).toThrow();
    });
});
describe('planForDay', () => {
    const base = { name: 'base', days: [] };
    const temp = { name: 'today', days: [] };
    it('uses the just-today version only on the day it was made', () => {
        expect(planForDay(base, { date: '2026-11-15', plan: temp }, '2026-11-15')).toBe(temp);
        expect(planForDay(base, { date: '2026-11-15', plan: temp }, '2026-11-16')).toBe(base);
        expect(planForDay(base, null, '2026-11-15')).toBe(base);
    });
});
import { emptyPlan, renameDay } from './workoutLog.js';
describe('emptyPlan and renameDay', () => {
    it('starts as a blank week the member can fill in', () => {
        const blank = emptyPlan();
        expect(blank.days).toHaveLength(7);
        expect(blank.days.every(day => day.exercises.length === 0)).toBe(true);
        expect(addExercise(blank, 'Monday', 'Squats').days[0].exercises).toEqual(['Squats']);
    });
    it('renames a day, trimming spaces, and refuses blanks', () => {
        expect(renameDay(emptyPlan(), 'Monday', '  Chest   and triceps ').days[0].title).toBe('Chest and triceps');
        expect(() => renameDay(emptyPlan(), 'Monday', '  ')).toThrow();
        expect(() => renameDay(emptyPlan(), 'Funday', 'x')).toThrow();
    });
});
