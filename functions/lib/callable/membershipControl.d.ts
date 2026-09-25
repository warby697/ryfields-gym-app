export declare function restartMembership(memberId: string, why: string, actorUid: string | null): Promise<{
    note: string;
    paymentsHandled: boolean;
}>;
export declare const suspendMembership: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    paymentsHandled: boolean;
    note: string;
    ok: boolean;
}>, unknown>;
export declare const cancelMembership: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    paymentsHandled: boolean;
    note: string;
    ok: boolean;
}>, unknown>;
export declare const restartMembershipForMember: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    note: string;
    paymentsHandled: boolean;
    ok: boolean;
}>, unknown>;
