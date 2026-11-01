export declare const TRIAL_DAYS = 7;
export declare const TRIAL_CLASS_CREDITS = 1;
type Millis = {
    toMillis(): number;
} | null | undefined;
export type TrialMember = {
    membershipStatus?: unknown;
    trialStartedAt?: unknown;
    trialEndsAt?: Millis;
    trialEligible?: unknown;
};
export declare function trialState(member: TrialMember, now: number): 'none' | 'active' | 'ended';
export declare function canStartTrial(member: TrialMember): {
    ok: true;
} | {
    ok: false;
    reason: string;
};
export declare const trialEndsAtFrom: (start: number) => number;
export {};
