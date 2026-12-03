export declare const SMS_STEPS_WHEN_EMAIL_TOO: number[];
export declare function smsText(step: number, input: {
    firstName: string;
    offer: string;
    joinUrl?: string;
}): string;
export declare class SmsOptedOut extends Error {
}
export type TextMessage = {
    to: string;
    body: string;
};
export type SendSms = (message: TextMessage) => Promise<void>;
export declare function twilioSender(config: {
    accountSid: string;
    authToken: string;
    from: string;
}): SendSms;
export declare function smsSenderFromEnv(env: Record<string, string | undefined>): SendSms | undefined;
