type Result = {
    method: string | null;
    nextDate: string | null;
    amountMinor: number | null;
};
export declare const myNextPayment: import("firebase-functions/v2/https").CallableFunction<any, Promise<Result>, unknown>;
export {};
