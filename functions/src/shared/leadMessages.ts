// The automatic emails sent to a new lead. Four steps: straight away, then the
// next day, day 3 and day 7. Most people who join do it in the first 48 hours,
// so the first three land inside that window or just after. Staff marking the
// lead as contacted (or anything further along) stops the rest, so nobody gets a
// nudge after a real conversation.
//
// Every message points at the join page, which has the prices and opening hours
// and three choices: join now, book a look round, or "not for me".

export const FOLLOW_UP_DELAYS_DAYS = [0, 1, 3, 7]
export const FOLLOW_UP_STEPS = FOLLOW_UP_DELAYS_DAYS.length
// Shown in the messages. Changed on the Leads page when the offer changes.
export const DEFAULT_OFFER = '£5 to start, then nothing more until 5 January'

export type LeadMessage = { subject: string; text: string }

export function leadMessage(step: number, input: { firstName: string; goal: string; offer: string; joinUrl?: string }): LeadMessage {
  const name = input.firstName.trim() || 'there'
  const offer = input.offer.trim() || DEFAULT_OFFER
  const goal = input.goal.trim().toLowerCase()
  const goalLine = goal ? `You said you're after: ${goal}. That is exactly the sort of thing we help with.\n\n` : ''
  const hello = `Hi ${name},\n\n`
  const page = input.joinUrl ? `Everything is on one page, prices and opening hours included: ${input.joinUrl}\n\n` : ''
  const signoff = 'Paul & Becky\nRyfields Gym & Fitness, Warrington'
  switch (step) {
    case 0:
      return {
        subject: `${name}, here's everything you need`,
        text: `${hello}Thanks for asking about Ryfields Gym. We're the small, calm one in Ryfields Village: open 6am to 8pm every day, no crowds, no egos, no long contract.\n\n${goalLine}Right now it's ${offer}.\n\n${page}You've got three choices, and all of them are fine by us:\n\n1. Join now. Takes two minutes and you can train this week.\n2. Come and see it first. Pick a time and Paul will show you round.\n3. Not for you. Tap that and we'll leave you in peace.\n\n${signoff}`,
      }
    case 1:
      return {
        subject: 'Quick one: join, look round, or leave it?',
        text: `${hello}Just making sure yesterday's email didn't get buried.\n\nIt's still ${offer}. If you'd rather see the place first, there are look-round times every week and it takes about 15 minutes.\n\n${page}Or just reply to this email with any question at all.\n\n${signoff}`,
      }
    case 2:
      return {
        subject: 'Not a big gym. That is the point.',
        text: `${hello}Most people who join us have tried a big gym and didn't like it: too busy, too loud, too many people watching.\n\nWe're the opposite. Small group classes with Becky, one to one coaching if you want it, and space to train at your own pace.\n\nThe offer is still ${offer}.\n\n${page}${signoff}`,
      }
    default:
      return {
        subject: 'Last note from us',
        text: `${hello}This is our last email about it, so we don't clog up your inbox.\n\nIf now's not the time, no problem at all. If it is, ${offer} is still there.\n\n${page}Good luck with your training either way.\n\n${signoff}`,
      }
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]!))

export function leadEmailHtml(text: string, unsubscribeUrl: string): string {
  // Links become proper buttons-in-text so they can be tapped on a phone.
  const body = escapeHtml(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#4f6a1f;font-weight:700">$1</a>').replace(/\n\n/g, '</p><p style="line-height:1.65">').replace(/\n/g, '<br>')
  return `<!doctype html><html><body style="margin:0;background:#f4f6ef;font-family:Arial,sans-serif;color:#263019"><div style="max-width:580px;margin:0 auto;padding:32px 18px"><div style="background:#fff;border-radius:18px;padding:32px;border-top:6px solid #8cab45"><div style="font-size:13px;font-weight:800;letter-spacing:.12em;color:#6f873c;margin-bottom:20px">RYFIELDS GYM &amp; FITNESS</div><p style="line-height:1.65">${body}</p><p style="margin-top:28px;color:#718061;font-size:12px">Don't want to hear from us about this? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#718061">Stop these emails</a>.</p></div></div></body></html>`
}

export function leadEmailText(text: string, unsubscribeUrl: string): string {
  return `${text}\n\n---\nDon't want to hear from us about this? Stop these emails: ${unsubscribeUrl}`
}
