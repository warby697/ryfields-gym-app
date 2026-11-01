export declare const CALL_OUTCOMES: readonly ["no_answer", "callback", "booked", "starting_trial", "not_interested"];
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export declare const MAX_NO_ANSWERS = 3;
export declare function londonDayStart(now: number, days: number): number;
export type CallUpdate = {
    status?: string;
    nextCallAt: number | null;
    callAttempts: number;
    note: string;
};
export declare function callOutcomeUpdate(current: {
    status: string;
    callAttempts: number;
}, outcome: CallOutcome, days: number, now: number): CallUpdate;
export declare function isDue(lead: {
    status: string;
    optedOut: boolean;
    nextCallAt: number | null;
}, now: number): boolean;
