import { type Firestore } from 'firebase-admin/firestore';
export declare const LEAD_STATUSES: readonly ["new", "contacted", "booked", "trial", "joined", "lost"];
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export declare function ukMobile(raw: unknown): string | null;
export type Keenness = 'hot' | 'warm' | 'cold' | '';
export declare const KEEN_QUESTION: RegExp;
export declare const TIME_QUESTION: RegExp;
export declare function keenFromAnswer(answer: string): Keenness;
export declare const AREA_QUESTION: RegExp;
export declare function nearbyFromAnswer(answer: string): boolean | null;
export declare function parseMetaFields(fieldData: Array<{
    name?: string;
    values?: string[];
}>): {
    keenness: Keenness;
    bestTime: string;
    area: string;
    nearby: boolean | null;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    goal: string;
};
export type NewLead = {
    firstName: string;
    lastName?: string;
    email?: string;
    phone?: string;
    goal?: string;
    source: 'meta' | 'manual' | 'website';
    campaign?: string;
    adName?: string;
    formName?: string;
    metaLeadId?: string;
    createdBy?: string;
    keenness?: Keenness;
    bestTime?: string;
    area?: string;
    nearby?: boolean | null;
    imported?: boolean;
    createdAtMs?: number | null;
};
export declare function saveLead(db: Firestore, input: NewLead): Promise<{
    id: string;
    duplicate: boolean;
}>;
export declare function leadStatusFromMember(member: {
    membershipStatus?: unknown;
    cardFirstMonthPaidAt?: unknown;
    trialStartedAt?: unknown;
}): 'joined' | 'trial' | null;
export declare function syncJoinedLeads(db: Firestore): Promise<number>;
