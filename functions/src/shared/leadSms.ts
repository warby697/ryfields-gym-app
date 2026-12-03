import { DEFAULT_OFFER } from './leadMessages.js'

// The text-message side of the lead follow-ups, sent through Twilio.
//
// The first text goes the moment the lead arrives from the advert: people who
// hear back within minutes are far more likely to pick up and join. Someone with
// an email gets texts on the first two steps (straight away and the next day);
// the emails carry the rest. Someone with only a mobile number gets a text at
// every step. Every text says "Reply STOP to opt out": Twilio blocks further
// texts to anyone who does, and we treat that as an opt-out too.

export const SMS_STEPS_WHEN_EMAIL_TOO = [0, 1]

export function smsText(step: number, input: { firstName: string; offer: string; joinUrl?: string }): string {
  const name = input.firstName.trim() || 'there'
  const offer = input.offer.trim() || DEFAULT_OFFER
  const link = input.joinUrl ? ` ${input.joinUrl}` : ''
  const stop = ' Reply STOP to opt out.'
  switch (step) {
    case 0: return `Hi ${name}, it's Paul at Ryfields Gym. Thanks for asking! It's ${offer}. Join now, book a look round, or tell us it's not for you, all here:${link}${stop}`
    case 1: return `Hi ${name}, Paul at Ryfields Gym. Fancy seeing the gym first? Pick a look-round time here:${link} Or just reply with any question.${stop}`
    case 2: return `Hi ${name}, Paul at Ryfields Gym. Still ${offer}. Small, quiet, no long contract.${link}${stop}`
    default: return `Hi ${name}, last message from Ryfields Gym. If now's not the time, no worries.${link}${stop}`
  }
}

export class SmsOptedOut extends Error {}

export type TextMessage = { to: string; body: string }
export type SendSms = (message: TextMessage) => Promise<void>

// `to` is the number in 44xxxxxxxxxx form that ukMobile() produces.
export function twilioSender(config: { accountSid: string; authToken: string; from: string }): SendSms {
  return async ({ to, body }) => {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: `+${to}`, From: config.from, Body: body }),
    })
    if (response.ok) return
    const detail = await response.json().catch(() => ({})) as { code?: number; message?: string }
    // 21610: the person replied STOP to an earlier text from this number.
    if (detail.code === 21610) throw new SmsOptedOut('They replied STOP')
    throw new Error(`Twilio ${response.status}: ${detail.message || 'send failed'}`)
  }
}

// The text and email senders, built from the site's settings. Shared by the
// ten-minute follow-up run and the instant first message from the advert.
export function smsSenderFromEnv(env: Record<string, string | undefined>): SendSms | undefined {
  const sid = env.TWILIO_ACCOUNT_SID?.trim(), token = env.TWILIO_AUTH_TOKEN?.trim(), sender = env.TWILIO_FROM?.trim()
  return sid && token && sender ? twilioSender({ accountSid: sid, authToken: token, from: sender }) : undefined
}
