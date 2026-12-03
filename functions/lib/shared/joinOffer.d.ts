export type VisitSlot = {
    day: number;
    time: string;
};
export type JoinOffer = {
    depositMinor: number;
    firstPaymentDate: string;
    target: number;
    plans: string[];
    visitSlots: VisitSlot[];
    visitCapacity: number;
    visitWeeksAhead: number;
    open: boolean;
};
export declare const DEFAULT_JOIN_OFFER: JoinOffer;
export declare function joinOfferFrom(data: Record<string, unknown> | undefined): JoinOffer;
export declare function londonMoment(date: string, time: string): number;
export declare function upcomingVisitSlots(offer: Pick<JoinOffer, 'visitSlots' | 'visitWeeksAhead'>, now: number): number[];
export declare const formatLondon: (atMs: number) => string;
export declare const formatDate: (date: string) => string;
export declare function ageOn(dob: string, now: number): number;
