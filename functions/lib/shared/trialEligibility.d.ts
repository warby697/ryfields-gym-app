import type { Firestore } from 'firebase-admin/firestore';
export type TrialEligibility = {
    trialEligible: true;
    trialLeadId: string;
} | Record<string, never>;
export declare function leadTrialEligibility(db: Firestore, email: string, leadRef?: string | null): Promise<TrialEligibility>;
export declare const leadJoinRef: (id: string, token: unknown) => string;
