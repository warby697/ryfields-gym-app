export type MetaEvent = {
    name: 'Lead' | 'Schedule' | 'Purchase' | 'QualifiedLead';
    eventId: string;
    email?: string;
    phone?: string | null;
    firstName?: string;
    lastName?: string;
    metaLeadId?: string | null;
    valueMinor?: number;
    sourceUrl?: string;
};
export declare function sendMetaEvent(event: MetaEvent): Promise<void>;
