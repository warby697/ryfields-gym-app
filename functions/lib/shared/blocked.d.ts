import { type Firestore } from 'firebase-admin/firestore';
export type Block = {
    id: string;
    reason: string;
    firstName: string;
    lastName: string;
};
export declare const blockKeys: (person: {
    firstName?: unknown;
    lastName?: unknown;
    dob?: unknown;
    email?: unknown;
    phone?: unknown;
}) => {
    nameKey: string;
    dob: string;
    emailKey: string;
    phoneKey: string;
};
export declare function findBlock(db: Firestore, person: Parameters<typeof blockKeys>[0]): Promise<Block | null>;
export declare function assertNotBlocked(db: Firestore, person: Parameters<typeof blockKeys>[0], attemptedTo: string): Promise<void>;
export declare const blockedMessage = "We can\u2019t set that up online. Please have a word with Paul or Becky at the gym and we\u2019ll sort it out with you.";
export declare const dbForBlocks: () => Firestore;
