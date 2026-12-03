import { createHmac, timingSafeEqual } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { parseMetaFields, saveLead } from '../../functions/lib/shared/leads.js'
import { sendEmail } from '../../functions/lib/shared/email.js'
import { runLeadFollowUps } from '../../functions/lib/shared/leadFollowUp.js'
import { smsSenderFromEnv } from '../../functions/lib/shared/leadSms.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// Facebook/Instagram lead forms land here. Meta only says "lead X arrived", so
// we fetch the answers from the Graph API and save them as a lead.
//
// Needs three settings on the site: META_APP_SECRET, META_VERIFY_TOKEN (any
// long random text, entered in Meta's webhook setup) and META_PAGE_ACCESS_TOKEN.
const GRAPH = 'https://graph.facebook.com/v21.0'

function validSignature(raw: string, header: string, secret: string) {
  const expected = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
  const a = Buffer.from(expected), b = Buffer.from(header)
  return a.length === b.length && timingSafeEqual(a, b)
}

// An email to the gym the moment a new enquiry arrives, so it can be rung straight away.
// A problem sending it never stops the lead being saved.
async function alertOwner(lead: { firstName: string; lastName?: string; email?: string; phone?: string; goal?: string; keenness?: string; area?: string; nearby?: boolean | null }) {
  const apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM
  const to = process.env.LEAD_ALERT_EMAIL?.trim() || 'ryfieldsgym@gmail.com'
  if (!apiKey || !from) return
  const name = `${lead.firstName} ${lead.lastName || ''}`.trim()
  const lines = [`Name: ${name}`, `Phone: ${lead.phone || 'not given'}`, `Email: ${lead.email || 'not given'}`, `Goal: ${lead.goal || 'not given'}`, `How soon: ${lead.keenness ? ({ hot: 'this week (ring first)', warm: 'this month', cold: 'just looking' } as Record<string, string>)[lead.keenness] : 'not asked'}`, `Lives: ${lead.area || 'not asked'}${lead.nearby === false ? ' (a fair way off)' : ''}`]
  const text = `New enquiry from the Facebook advert.\n\n${lines.join('\n')}\n\nRing them while they are still interested. Then mark them as contacted on the Leads page so the automatic emails stop:\nhttps://app.ryfieldsgym.com/leads`
  const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]!))
  const html = `<div style="font-family:Arial,sans-serif;color:#263019"><p><strong>New enquiry from the Facebook advert.</strong></p><p>${lines.map(esc).join('<br>')}</p><p>Ring them while they are still interested. Then mark them as contacted on the <a href="https://app.ryfieldsgym.com/leads">Leads page</a> so the automatic emails stop.</p></div>`
  try {
    const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject: `New enquiry: ${name}`, text, html }) })
    if (!res.ok) console.error('Lead alert email failed', res.status, await res.text())
  } catch (error) {
    console.error('Lead alert email failed', error)
  }
}

async function instantFollowUp(db: ReturnType<typeof getFirestore>, leadId: string) {
  const apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM
  if (!apiKey || !from) return
  try {
    await runLeadFollowUps(db, {
      now: Date.now(), baseUrl: process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com', onlyLeadId: leadId,
      send: async message => { await sendEmail({ ...message, from, apiKey }) },
      sendSms: smsSenderFromEnv(process.env),
    })
  } catch (error) {
    // The ten-minute run picks it up instead.
    console.error('Instant lead follow-up failed', leadId, error)
  }
}

export default async (req: Request) => {
  const secret = process.env.META_APP_SECRET?.trim(), verifyToken = process.env.META_VERIFY_TOKEN?.trim(), pageToken = process.env.META_PAGE_ACCESS_TOKEN?.trim()
  if (req.method === 'GET') {
    // Meta's one-off handshake when the webhook is first set up.
    const url = new URL(req.url)
    if (verifyToken && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === verifyToken) {
      return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 })
    }
    return new Response('Forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  if (!secret || !pageToken) return new Response('Lead capture is not configured.', { status: 503 })
  const raw = await req.text()
  if (!validSignature(raw, req.headers.get('x-hub-signature-256') || '', secret)) return new Response('Bad signature', { status: 401 })

  const db = getFirestore()
  let failed = 0
  const body = JSON.parse(raw) as { entry?: Array<{ changes?: Array<{ field?: string; value?: { leadgen_id?: string } }> }> }
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const leadId = change.field === 'leadgen' ? change.value?.leadgen_id : undefined
      if (!leadId) continue
      try {
        const res = await fetch(`${GRAPH}/${encodeURIComponent(leadId)}?fields=field_data,campaign_name,ad_name,form_id&access_token=${encodeURIComponent(pageToken)}`)
        if (!res.ok) throw new Error(`Graph ${res.status}`)
        const lead = await res.json() as { field_data?: Array<{ name?: string; values?: string[] }>; campaign_name?: string; ad_name?: string; form_id?: string }
        const fields = parseMetaFields(lead.field_data || [])
        if (!fields.firstName || (!fields.phone && !fields.email)) throw new Error('Lead had no name or contact details')
        const saved = await saveLead(db, { ...fields, source: 'meta', campaign: lead.campaign_name, adName: lead.ad_name, formName: lead.form_id, metaLeadId: leadId })
        if (!saved.duplicate) {
          // The first text and email go now, not at the next ten-minute run: people who hear back within minutes are the ones who pick up.
          await instantFollowUp(db, saved.id)
          await alertOwner(fields)
        }
      } catch (error) {
        failed++
        console.error('Could not save Meta lead', leadId, error)
      }
    }
  }
  // A non-200 makes Meta retry, which is what we want if anything failed.
  return new Response(failed ? 'Retry' : 'OK', { status: failed ? 500 : 200 })
}
