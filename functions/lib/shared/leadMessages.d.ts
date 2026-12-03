export declare const FOLLOW_UP_DELAYS_DAYS: number[];
export declare const FOLLOW_UP_STEPS: number;
export declare const DEFAULT_OFFER = "\u00A35 to start, then nothing more until 5 January";
export type LeadMessage = {
    subject: string;
    text: string;
};
export declare function leadMessage(step: number, input: {
    firstName: string;
    goal: string;
    offer: string;
    joinUrl?: string;
}): LeadMessage;
export declare function leadEmailHtml(text: string, unsubscribeUrl: string): string;
export declare function leadEmailText(text: string, unsubscribeUrl: string): string;
