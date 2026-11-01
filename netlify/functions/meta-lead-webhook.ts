import { createHmac, timingSafeEqual } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { parseMetaFields, saveLead } from '../../functions/lib/shared/leads.js'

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
        await saveLead(db, { ...fields, source: 'meta', campaign: lead.campaign_name, adName: lead.ad_name, formName: lead.form_id, metaLeadId: leadId })
      } catch (error) {
        failed++
        console.error('Could not save Meta lead', leadId, error)
      }
    }
  }
  // A non-200 makes Meta retry, which is what we want if anything failed.
  return new Response(failed ? 'Retry' : 'OK', { status: failed ? 500 : 200 })
}
