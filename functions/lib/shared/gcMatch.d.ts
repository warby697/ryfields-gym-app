import { type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
export type GcCustomer = {
    id: string;
    email?: string | null;
    given_name?: string | null;
    family_name?: string | null;
};
export type GcMatch = {
    member: QueryDocumentSnapshot | null;
    how: 'email' | 'email+name' | null;
    candidates: number;
};
export declare function matchMemberForCustomer(db: Firestore, customer: GcCustomer): Promise<GcMatch>;
export declare function linkMemberToCustomer(member: QueryDocumentSnapshot, customerId: string, how: string): Promise<void>;
