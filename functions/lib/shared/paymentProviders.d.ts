export declare function goCardless<T>(path: string, options?: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
}): Promise<T>;
export declare function stripe<T>(path: string, form?: Record<string, string>, method?: string): Promise<T>;
export type Subscription = {
    id: string;
    status: string;
};
export declare const pauseGoCardless: (id: string) => Promise<Subscription>;
export declare const resumeGoCardless: (id: string) => Promise<Subscription>;
export declare const cancelGoCardless: (id: string) => Promise<Subscription>;
export declare const readGoCardless: (id: string) => Promise<Subscription>;
export declare const pauseStripe: (id: string) => Promise<Subscription>;
export declare const resumeStripe: (id: string) => Promise<Subscription>;
export declare const readStripe: (id: string) => Promise<Subscription>;
export declare const cancelStripe: (id: string) => Promise<Subscription>;
