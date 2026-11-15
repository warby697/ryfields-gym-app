export type LoggedSet = {
    weight: number | null;
    reps: number | null;
};
export declare function londonDate(ms: number): string;
export declare function cleanSets(sets: Array<{
    weight?: number | null;
    reps?: number | null;
}>): LoggedSet[];
