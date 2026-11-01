// The automatic emails sent to a new lead. Four steps: straight away, then on
// day 2, day 5 and day 7. Staff marking the lead as contacted (or anything
// further along) stops the rest, so nobody gets a nudge after a real conversation.

export const FOLLOW_UP_DELAYS_DAYS = [0, 2, 5, 7]
export const FOLLOW_UP_STEPS = FOLLOW_UP_DELAYS_DAYS.length
export const DEFAULT_OFFER = 'a free trial'

export type LeadMessage = { subject: string; text: string }

export function leadMessage(step: number, input: { firstName: string; goal: string; offer: string; joinUrl?: string }): LeadMessage {
  const name = input.firstName.trim() || 'there'
  const offer = input.offer.trim() || DEFAULT_OFFER
  const goal = input.goal.trim().toLowerCase()
  const goalLine = goal ? `You told us your main goal is ${goal}, and we can help with that.\n\n` : ''
  const hello = `Hi ${name},\n\n`
  const join = input.joinUrl ? `\n\nPrefer to sign up online? You can do it here: ${input.joinUrl}` : ''
  const signoff = '\n\nPaul & Becky\nRyfields Gym & Fitness, Warrington'
  switch (step) {
    case 0:
      return { subject: `Thanks for getting in touch, ${name}`, text: `${hello}Thanks for your interest in Ryfields Gym.\n\n${goalLine}We'd love to show you around and get you started with ${offer}. Just reply to this email with a day and time that suits you and we'll book you in.${signoff}` }
    case 1:
      return { subject: 'Still keen to get started?', text: `${hello}Just a quick nudge in case my first email got lost. We'd still love to welcome you in for ${offer}.\n\nReply with a day and time that works and we'll get you booked.${join}${signoff}` }
    case 2:
      return { subject: 'Your visit to Ryfields Gym', text: `${hello}It can be hard to take the first step, so I'll make it easy: pick a day, tell us roughly what time, and we'll be there to show you around and look after you.\n\nIf it helps, ask us anything about classes, prices or what to wear.${join}${signoff}` }
    default:
      return { subject: 'Last chance to take us up on it', text: `${hello}This is our last email about it, so we don't clog up your inbox. ${offer.charAt(0).toUpperCase()}${offer.slice(1)} is still yours if you'd like it. Just reply and we'll sort a time.\n\nEither way, good luck with your training.${join}${signoff}` }
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]!))

export function leadEmailHtml(text: string, unsubscribeUrl: string): string {
  const body = escapeHtml(text).replace(/\n\n/g, '</p><p style="line-height:1.65">').replace(/\n/g, '<br>')
  return `<!doctype html><html><body style="margin:0;background:#f4f6ef;font-family:Arial,sans-serif;color:#263019"><div style="max-width:580px;margin:0 auto;padding:32px 18px"><div style="background:#fff;border-radius:18px;padding:32px;border-top:6px solid #8cab45"><div style="font-size:13px;font-weight:800;letter-spacing:.12em;color:#6f873c;margin-bottom:20px">RYFIELDS GYM &amp; FITNESS</div><p style="line-height:1.65">${body}</p><p style="margin-top:28px;color:#718061;font-size:12px">Don't want to hear from us about this? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#718061">Stop these emails</a>.</p></div></div></body></html>`
}

export function leadEmailText(text: string, unsubscribeUrl: string): string {
  return `${text}\n\n---\nDon't want to hear from us about this? Stop these emails: ${unsubscribeUrl}`
}
