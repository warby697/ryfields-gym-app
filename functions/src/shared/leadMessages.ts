// The automatic emails sent to a new lead. Four steps: straight away, then on
// day 2, day 5 and day 7. Staff marking the lead as contacted (or anything
// further along) stops the rest, so nobody gets a nudge after a real conversation.

export const FOLLOW_UP_DELAYS_DAYS = [0, 2, 5, 7]
export const FOLLOW_UP_STEPS = FOLLOW_UP_DELAYS_DAYS.length
export const DEFAULT_OFFER = 'a free week'

export type LeadMessage = { subject: string; text: string }

export function leadMessage(step: number, input: { firstName: string; goal: string; offer: string; joinUrl?: string }): LeadMessage {
  const name = input.firstName.trim() || 'there'
  const offer = input.offer.trim() || DEFAULT_OFFER
  const Offer = `${offer.charAt(0).toUpperCase()}${offer.slice(1)}`
  const goal = input.goal.trim().toLowerCase()
  const goalLine = goal ? `You said you're after: ${goal}. We'd be happy to help with that.\n\n` : ''
  const hello = `Hi ${name},\n\n`
  const start = input.joinUrl ? `Start your free week here, it only takes a couple of minutes: ${input.joinUrl}\n\n` : ''
  const signoff = 'Paul & Becky\nRyfields Gym & Fitness, Warrington'
  switch (step) {
    case 0:
      return {
        subject: `Thanks for getting in touch, ${name}`,
        text: `${hello}Thanks for your interest in Ryfields Gym.\n\n${goalLine}We're a quiet, relaxed gym with everything you need and no crowds, so it's a lovely place to train if big busy gyms aren't your thing.\n\nYou're welcome to try us for ${offer}, with nothing to pay and no card needed.\n\n${start}Or if you'd rather have a look round first, just reply with a day and time and we'll be happy to show you around.\n\n${signoff}`,
      }
    case 1:
      return {
        subject: 'Still thinking about it?',
        text: `${hello}Just a quick nudge in case my first email got lost. ${Offer} is there whenever you want it, and there's no pressure at all.\n\n${start}Or reply and we'll arrange a quiet look round for you.\n\n${signoff}`,
      }
    case 2:
      return {
        subject: 'Come and see for yourself',
        text: `${hello}The best way to know whether a gym suits you is to spend a little time in it. Ours is quiet and friendly, and your first week is free.\n\nIf it helps, ask us anything about classes, opening times or what to expect.\n\n${start}${signoff}`,
      }
    default:
      return {
        subject: 'Last note from us',
        text: `${hello}This is our last email about it, so we don't clog up your inbox. ${Offer} is still yours if you'd like it.\n\n${start}Either way, good luck with your training.\n\n${signoff}`,
      }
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
