import type { Firestore } from 'firebase-admin/firestore';
export declare const DEFAULT_PRICES: {
    dropInMinor: number;
    personalTrainingMinor: number;
    ptBlock5Minor: number;
    ptBlock10Minor: number;
    depositMinor: number;
    plans: Record<string, number>;
};
export type Prices = {
    dropInMinor: number;
    personalTrainingMinor: number;
    ptBlock5Minor: number;
    ptBlock10Minor: number;
    depositMinor: number;
    plans: Record<string, number>;
};
export declare function loadPrices(db: Firestore): Promise<Prices>;
export declare const pounds: (minor: number) => string;
export declare const planPrice: (prices: Prices, id: string) => number;
