import { createHash } from 'node:crypto'

// Tells Meta what happened after the advert: who booked a look round and who joined.
//
// Without this, Meta only learns who fills in forms, so it goes looking for more
// form-fillers. With it, the campaign can be set to find people like the ones who
// actually joined. Uses Meta's Conversions API.
//
// Needs two settings on the site: META_DATASET_ID (the dataset, or pixel, id from
// Events Manager) and META_CAPI_TOKEN (an access token made in Events Manager).
// Until both exist this quietly does nothing, and it never stops a join or a booking.

const GRAPH = 'https://graph.facebook.com/v21.0'
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

export type MetaEvent = {
  name: 'Lead' | 'Schedule' | 'Purchase' | 'QualifiedLead'
  eventId: string
  email?: string
  phone?: string | null // 44xxxxxxxxxx
  firstName?: string
  lastName?: string
  metaLeadId?: string | null
  valueMinor?: number
  sourceUrl?: string
}

export async function sendMetaEvent(event: MetaEvent): Promise<void> {
  const dataset = process.env.META_DATASET_ID?.trim(), token = process.env.META_CAPI_TOKEN?.trim()
  if (!dataset || !token) return
  const user: Record<string, unknown> = {}
  if (event.email) user.em = [sha(event.email.trim().toLowerCase())]
  if (event.phone) user.ph = [sha(event.phone.replace(/\D/g, ''))]
  if (event.firstName) user.fn = [sha(event.firstName.trim().toLowerCase())]
  if (event.lastName) user.ln = [sha(event.lastName.trim().toLowerCase())]
  // A lead from an instant form is matched back to it by its lead id.
  if (event.metaLeadId) user.lead_id = Number(event.metaLeadId)
  user.country = [sha('gb')]
  const body = {
    data: [{
      event_name: event.name,
      event_time: Math.floor(Date.now() / 1000),
      event_id: event.eventId,
      action_source: event.metaLeadId ? 'system_generated' : 'website',
      ...(event.sourceUrl && !event.metaLeadId ? { event_source_url: event.sourceUrl } : {}),
      user_data: user,
      custom_data: {
        ...(event.valueMinor ? { currency: 'GBP', value: event.valueMinor / 100 } : {}),
        // Meta's lead-quality reporting wants these on anything tied back to an instant form.
        ...(event.metaLeadId ? { event_source: 'crm', lead_event_source: 'Ryfields Gym app' } : {}),
      },
    }],
  }
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(dataset)}/events?access_token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) console.error('Meta conversion not accepted', event.name, res.status, await res.text())
  } catch (error) {
    console.error('Meta conversion failed', event.name, error)
  }
}
