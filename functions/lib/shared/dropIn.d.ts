import { type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
export declare const DROP_IN_MINOR: number;
export declare class DropInError extends Error {
    readonly status: number;
    constructor(message: string, status?: number);
}
export declare function dropInProblem(s: {
    status?: unknown;
    creditExempt?: unknown;
    startsAt: number;
    capacity: number;
    booked: number;
}, now: number): string | null;
export declare const dropInSchema: z.ZodObject<{
    sessionId: z.ZodString;
    firstName: z.ZodString;
    lastName: z.ZodString;
}, z.core.$strip>;
export declare function startDropIn(db: Firestore, raw: unknown, deps: {
    base: string;
    stripeKey: string;
    now: number;
    embedded: boolean;
}): Promise<{
    clientSecret: string | null;
    url: string | null;
}>;
type Session = {
    id: string;
    status?: string;
    payment_status?: string;
    amount_total?: number;
    payment_intent?: string | null;
    customer_details?: {
        email?: string | null;
        phone?: string | null;
    } | null;
};
export declare function fetchCheckout(stripeKey: string, sessionId: string): Promise<Session | null>;
export declare function completeDropIn(db: Firestore, id: string, checkout: Session, deps: {
    base: string;
}): Promise<void>;
export declare function dropInStatus(db: Firestore, id: string, token: string): Promise<{
    status: string;
    firstName: string;
    className: string;
    when: string;
    location: string;
    email: string;
}>;
export {};
