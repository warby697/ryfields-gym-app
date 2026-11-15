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
};
export type PlanLike = {
    days: PlanDay[];
} & Record<string, unknown>;
export declare function swapExercise<T extends PlanLike>(plan: T, dayName: string, from: string, to: string): T;
export declare function progressSince(previous: LoggedSet[], current: LoggedSet[]): 'up' | 'same' | 'down' | null;
