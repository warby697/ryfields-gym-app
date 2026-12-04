import { type DocumentSnapshot, type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { type JoinOffer } from './joinOffer.js';
export declare class JoinError extends Error {
    readonly status: number;
    constructor(message: string, status?: number);
}
export declare function loadOffer(db: Firestore): Promise<JoinOffer>;
export declare function depositOfferLive(offer: JoinOffer, now: number): boolean;
export declare function memberCount(db: Firestore): Promise<number>;
export type PublicPlan = {
    id: string;
    name: string;
    priceMinor: number;
    interval: 'monthly' | 'annual';
};
export declare function publicPlans(db: Firestore, offer: JoinOffer): Promise<PublicPlan[]>;
export declare function visitSlotsWithSpace(db: Firestore, offer: JoinOffer, now: number): Promise<{
    at: number;
    label: string;
    left: number;
}[]>;
export declare function leadFromRef(db: Firestore, ref: unknown): Promise<DocumentSnapshot | null>;
export declare const joinSchema: z.ZodObject<{
    plan: z.ZodString;
    ref: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare function startJoin(db: Firestore, raw: unknown, deps: {
    base: string;
    stripeKey: string;
    now: number;
    embedded: boolean;
}): Promise<{
    clientSecret: string | null;
    url: string | null;
    joinId: string;
}>;
type Session = {
    id: string;
    status?: string;
    payment_status?: string;
    amount_total?: number;
    customer?: string | null;
    subscription?: string | null;
    invoice?: string | null;
    customer_details?: {
        email?: string | null;
        name?: string | null;
        phone?: string | null;
        address?: {
            postal_code?: string | null;
        } | null;
    } | null;
};
export declare function fetchStripeSession(stripeKey: string, sessionId: string): Promise<Session | null>;
export declare function completeJoin(db: Firestore, joinId: string, session: Session, deps: {
    base: string;
    stripeKey?: string;
}): Promise<{
    memberId: string | null;
}>;
export declare function joinStatus(db: Firestore, joinId: string, token: string): Promise<{
    firstName: string;
    plan: string;
    email: string;
    firstPayment: string;
    amount: string;
    interval: string;
    paid: boolean;
    blocked: boolean;
    alreadyMember: boolean;
    memberNumber: string;
}>;
export declare const visitSchema: z.ZodObject<{
    at: z.ZodNumber;
    firstName: z.ZodString;
    lastName: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    email: z.ZodString;
    phone: z.ZodString;
    ref: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare function bookVisit(db: Firestore, raw: unknown, deps: {
    now: number;
    base: string;
}): Promise<{
    when: string;
}>;
export declare function notForMe(db: Firestore, ref: unknown): Promise<{
    ok: boolean;
}>;
export declare const contactSchema: z.ZodObject<{
    firstName: z.ZodString;
    lastName: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    phone: z.ZodString;
    email: z.ZodUnion<[z.ZodOptional<z.ZodString>, z.ZodLiteral<"">]>;
    ref: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export declare function requestContact(db: Firestore, raw: unknown, kind: 'callback' | 'waitlist'): Promise<{
    ok: boolean;
}>;
export declare function ensureMemberLogin(db: Firestore, memberId: string): Promise<string | null>;
export declare function setPasswordLink(db: Firestore, joinId: string, token: string, appBase: string): Promise<string>;
export {};
