import { type Keenness } from './leads.js';
export type ImportedLead = {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    goal: string;
    keenness: Keenness;
    bestTime: string;
    campaign: string;
    adName: string;
    formName: string;
    metaLeadId: string;
    createdAtMs: number | null;
};
export declare function parseDelimited(text: string): string[][];
export declare function parseLeadFile(text: string): {
    leads: ImportedLead[];
    skipped: number;
    problem?: string;
};
