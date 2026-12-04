import { type Firestore } from 'firebase-admin/firestore';
export declare const FAMILY_TYPE_ID = "family";
export declare const FAMILY_PLUS_TYPE_ID = "family_plus";
export declare const FAMILY_TYPES: string[];
export declare const PLUS_PAYER_TYPES: string[];
export declare const isFamilyType: (id: unknown) => boolean;
export declare const FAMILY_PAYER_TYPES: string[];
export declare const FAMILY_MIN_AGE = 13;
export declare const FAMILY_MIN_MONTHS = 150;
export declare class FamilyError extends Error {
    readonly code: 'invalid-argument' | 'failed-precondition' | 'permission-denied' | 'already-exists';
    constructor(message: string, code?: 'invalid-argument' | 'failed-precondition' | 'permission-denied' | 'already-exists');
}
export type FamilyInput = {
    firstName: string;
    lastName: string;
    dob: string;
    email?: string;
    relationship: string;
    sameAddress: true;
    planId?: string;
};
export declare function ageInMonths(dob: string, now?: number): number;
export declare function ageOn(dob: string, now?: number): number;
export declare function checkFamilyAdd(db: Firestore, payerUid: string, input: FamilyInput): Promise<{
    payer: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData, FirebaseFirestore.DocumentData>;
    firstName: string;
    lastName: string;
    email: string;
    priceMinor: number;
    typeId: string;
    typeName: string;
}>;
export declare function createFamilyRequest(db: Firestore, payerUid: string, input: FamilyInput): Promise<{
    payer: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData, FirebaseFirestore.DocumentData>;
    firstName: string;
    lastName: string;
    email: string;
    priceMinor: number;
    typeId: string;
    typeName: string;
    requestId: string;
    memberId: string;
    token: string;
}>;
type Session = {
    id: string;
    customer?: string | null;
    subscription?: string | null;
    invoice?: string | null;
    amount_total?: number | null;
};
export declare function completeFamilyAdd(db: Firestore, requestId: string, session: Session): Promise<{
    memberId: string;
}>;
export declare function familyPasswordLink(db: Firestore, requestId: string, token: string, appBase: string): Promise<string>;
export {};
