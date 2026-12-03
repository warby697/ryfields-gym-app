import { type Firestore } from 'firebase-admin/firestore';
import { type SendSms } from './leadSms.js';
export type FollowUpLead = {
    status: string;
    optedOut: boolean;
    alreadyMemberId: string | null;
    email: string;
    mobile: string | null;
    createdAt: number;
    followUpStep: number;
    followUpFailures: number;
};
export declare function channelsFor(lead: Pick<FollowUpLead, 'email' | 'mobile'>, step: number, canSms: boolean): {
    email: boolean;
    sms: boolean;
};
export declare function nextAction(lead: FollowUpLead, now: number, canSms?: boolean): {
    step: number;
    action: 'send' | 'skip';
} | null;
export type Send = (message: {
    to: string;
    subject: string;
    text: string;
    html: string;
}) => Promise<void>;
export declare const unsubscribeUrl: (baseUrl: string, id: string, token: string) => string;
export declare function runLeadFollowUps(db: Firestore, deps: {
    now: number;
    baseUrl: string;
    send: Send;
    sendSms?: SendSms;
    onlyLeadId?: string;
}): Promise<{
    enabled: boolean;
    sent: number;
    skipped: number;
    failed: number;
}>;
