export declare function whatsappNumber(raw: unknown): string | null;
export declare const chaseList: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    rows: Record<string, unknown>[];
    countedAt: string;
}>, unknown>;
export declare const markChased: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const sendChaseEmail: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
    sentTo: string;
}>, unknown>;
export declare const blockPerson: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
    matchedOn: {
        email: boolean;
        mobile: boolean;
        nameAndDob: boolean;
    };
}>, unknown>;
export declare const unblockPerson: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
