import type { TransactionalEmailKind } from './emailOutbox.js';
export declare const MILESTONES: number[];
export declare const QUIET_AFTER_DAYS = 14;
export declare const QUIET_GIVE_UP_DAYS = 45;
export type RetentionMember = {
    id: string;
    createdAt: number;
    optedOutOfNudges: boolean;
    skip: boolean;
};
export type RetentionAction = {
    memberId: string;
    kind: TransactionalEmailKind;
    key: string;
    variables: Record<string, string | number>;
};
export declare function retentionActions(members: RetentionMember[], visitsByMember: Map<string, number[]>, now: number): RetentionAction[];
