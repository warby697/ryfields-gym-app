import { DEFAULT_OFFER } from './leadMessages.js'

// The text-message side of the lead follow-ups, sent through Twilio.
//
// Someone with an email gets a text on the first and third steps (straight away
// and day 5); the emails carry the rest. Someone with only a mobile number gets
// a text at every step. Every text says "Reply STOP to opt out": Twilio blocks
// further texts to anyone who does, and we treat that as an opt-out too.

export const SMS_STEPS_WHEN_EMAIL_TOO = [0, 2]

export function smsText(step: number, input: { firstName: string; offer: string; joinUrl?: string }): string {
  const name = input.firstName.trim() || 'there'
  const offer = input.offer.trim() || DEFAULT_OFFER
  const link = input.joinUrl ? ` Start it here: ${input.joinUrl}` : ''
  const stop = ' Reply STOP to opt out.'
  switch (step) {
    case 0: return `Hi ${name}, it's Paul at Ryfields Gym. Thanks for your interest! Try our quiet, friendly gym for ${offer}, nothing to pay.${link}${stop}`
    case 1: return `Hi ${name}, Paul at Ryfields Gym again. Still keen? ${offer.charAt(0).toUpperCase()}${offer.slice(1)} is there whenever you want it, no pressure.${link}${stop}`
    case 2: return `Hi ${name}, Paul at Ryfields Gym. We'd still love to see you for ${offer}. Ask us anything about classes or what to expect.${link}${stop}`
    default: return `Hi ${name}, last message from Ryfields Gym. ${offer.charAt(0).toUpperCase()}${offer.slice(1)} is still yours if you want it.${link}${stop}`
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
