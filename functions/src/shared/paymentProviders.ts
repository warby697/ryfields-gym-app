import { HttpsError } from 'firebase-functions/v2/https'

// Talking to GoCardless and Stripe from a callable. Both keys come from the
// environment the Netlify dispatcher runs in, the same way Direct Debit setup does.

const cleanKey = (raw: string) => raw.trim().replace(/^['"]|['"]$/g, '').replace(/^Bearer\s+/i, '')

export async function goCardless<T>(path: string, options: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  const raw = process.env.GOCARDLESS_ACCESS_TOKEN
  if (!raw) throw new HttpsError('failed-precondition', 'Direct Debit is not set up on this site.')
  const token = cleanKey(raw)
  const live = token.startsWith('live_') ? true : token.startsWith('sandbox_') ? false
    : String(process.env.GOCARDLESS_ENVIRONMENT || 'live').trim().toLowerCase() === 'live'
  const res = await fetch(`${live ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'}${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06',
      'Content-Type': 'application/json', Accept: 'application/json',
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const json = await res.json() as Record<string, unknown> & { error?: { message?: string } }
  if (!res.ok) throw new HttpsError('internal', json?.error?.message || `GoCardless refused: ${path}`)
  const key = Object.keys(json).find(k => k !== 'meta')
  return (key ? json[key] : json) as T
}

export async function stripe<T>(path: string, form?: Record<string, string>, method = 'POST'): Promise<T> {
  const raw = process.env.STRIPE_SECRET_KEY
  if (!raw) throw new HttpsError('failed-precondition', 'Card payments are not set up on this site.')
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: form || method !== 'GET' ? method : 'GET',
    headers: {
      Authorization: `Bearer ${cleanKey(raw)}`,
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : undefined,
  })
  const json = await res.json() as Record<string, unknown> & { error?: { message?: string } }
  if (!res.ok) throw new HttpsError('internal', json?.error?.message || `Stripe refused: ${path}`)
  return json as T
}

export type Subscription = { id: string; status: string }

// Pausing with no end date: GoCardless holds the subscription until we resume it.
export const pauseGoCardless = (id: string) => goCardless<Subscription>(`/subscriptions/${id}/actions/pause`, { method: 'POST', body: { data: {} } })
export const resumeGoCardless = (id: string) => goCardless<Subscription>(`/subscriptions/${id}/actions/resume`, { method: 'POST', body: { data: {} } })
export const cancelGoCardless = (id: string) => goCardless<Subscription>(`/subscriptions/${id}/actions/cancel`, { method: 'POST', body: { data: {} } })
export const readGoCardless = (id: string) => goCardless<Subscription>(`/subscriptions/${id}`)

export const pauseStripe = (id: string) => stripe<Subscription>(`/subscriptions/${id}`, { 'pause_collection[behavior]': 'void' })
export const resumeStripe = (id: string) => stripe<Subscription>(`/subscriptions/${id}`, { pause_collection: '' })
export const readStripe = (id: string) => stripe<Subscription>(`/subscriptions/${id}`, undefined, 'GET')
export const cancelStripe = (id: string) => stripe<Subscription>(`/subscriptions/${id}`, undefined, 'DELETE')
