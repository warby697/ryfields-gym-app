export declare const listLeads: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    leads: {
        id: string;
        firstName: any;
        lastName: any;
        email: any;
        phone: any;
        whatsapp: any;
        goal: any;
        source: any;
        campaign: any;
        adName: any;
        status: any;
        notes: any;
        optedOut: boolean;
        repeatEnquiries: number;
        nextCallAt: number | null;
        trialEndsAt: number | null;
        lastCalledAt: number | null;
        callAttempts: number;
        keenness: string;
        bestTime: string;
        area: string;
        nearby: any;
        joinRef: string;
        joinedMemberNumber: any;
        followUpStep: number;
        followUpFailures: number;
        alreadyMemberId: any;
        createdAt: number | null;
        lastContactedAt: number | null;
        visitAt: number | null;
        archived: boolean;
    }[];
}>, unknown>;
export declare const addLead: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    id: string;
    duplicate: boolean;
}>, unknown>;
export declare const updateLead: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const getLeadSettings: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    enabled: boolean;
    offer: string;
    smsReady: boolean;
    texts: string[];
    retention: boolean;
}>, unknown>;
export declare const setLeadSettings: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const previewLeadEmails: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    sentTo: string;
}>, unknown>;
export declare const importLeads: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    added: number;
    alreadyHad: number;
    skipped: number;
}>, unknown>;
export declare const logCall: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
    duplicate: boolean;
    note: string;
} | {
    ok: boolean;
    note: string;
    duplicate?: undefined;
}>, unknown>;
