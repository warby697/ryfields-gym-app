export type LoggedSet = {
    weight: number | null;
    reps: number | null;
};
export declare function londonDate(ms: number): string;
export declare function cleanSets(sets: Array<{
    weight?: number | null;
    reps?: number | null;
}>): LoggedSet[];
export type PlanDay = {
    day: string;
    title: string;
    mobility?: string[];
    exercises: string[];
    swaps?: Array<{
        now: string;
        was: string;
    }>;
    added?: string[];
};
export type PlanLike = {
    days: PlanDay[];
} & Record<string, unknown>;
export declare function swapExercise<T extends PlanLike>(plan: T, dayName: string, from: string, to: string): T;
export declare function progressSince(previous: LoggedSet[], current: LoggedSet[]): 'up' | 'same' | 'down' | null;
export declare function addExercise<T extends PlanLike>(plan: T, dayName: string, name: string, at?: number): T;
export declare function removeExercise<T extends PlanLike>(plan: T, dayName: string, name: string): T;
export declare function planForDay<T extends PlanLike>(plan: T, today: {
    date?: string;
    plan?: T;
} | null | undefined, date: string): T;
export declare function moveExercise<T extends PlanLike>(plan: T, dayName: string, name: string, direction: 'up' | 'down'): T;
export declare const EMPTY_WEEK: string[];
export declare function emptyPlan(): PlanLike & {
    name: string;
};
export declare function renameDay<T extends PlanLike>(plan: T, dayName: string, title: string): T;
