// Lets a member replace a failed card without needing an account.
//
// Someone whose payment has just bounced is the last person who should be made
// to create a login first, so this works off a one-time link emailed to them.
// The link carries a random token; we store only its hash, so the database never
// holds anything that could be replayed. The card itself is handled entirely by
// Stripe's own hosted page - it never touches us.
import { createHash } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

export const digest = (token: string) => createHash('sha256').update(token).digest('hex')

const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

// A dead end should still feel like the gym talking, not a server error.
const page = (title: string, body: string, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Ryfields Gym</title><style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;
 font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;background:#f5f3ed;color:#17231d}
.card{background:#fff;border-radius:18px;padding:34px;max-width:460px;box-shadow:0 20px 50px #06110b1f}
h1{font-size:22px;margin:0 0 12px}p{margin:0 0 12px;color:#3d474180}p{color:#4a534d}
a.btn{display:inline-block;margin-top:10px;background:#15451c;color:#fff;text-decoration:none;
 padding:13px 22px;border-radius:10px;font-weight:700}
@media(prefers-color-scheme:dark){body{background:#101713;color:#edf1ec}.card{background:#19231e;box-shadow:none}p{color:#a6afa9}}
</style></head><body><div class="card"><h1>${esc(title)}</h1>${body}</div></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })

const stripe = async (path: string, body?: Record<string, string>) => {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim()
  if (!key) throw new Error('no stripe key configured')
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: body ? new URLSearchParams(body).toString() : undefined,
  })
  const json = await res.json() as Record<string, unknown> & { error?: { message?: string } }
  if (!res.ok) throw new Error(json.error?.message || `stripe ${path} -> ${res.status}`)
  return json
}

export default async (req: Request) => {
  const token = new URL(req.url).searchParams.get('token') || ''
  const contact = '<p>Please give Paul or Becky a shout and we’ll sort it out for you in a minute.</p>'
  if (!token) return page('That link doesn’t look right', contact, 400)

  const db = getFirestore()
  const ref = db.collection('cardFixLinks').doc(digest(token))
  const link = await ref.get()
  if (!link.exists) return page('That link has already been used', contact, 404)

  const expiresAt = link.get('expiresAt')?.toMillis?.() || 0
  if (expiresAt && expiresAt < Date.now())
    return page('That link has run out', '<p>Links last 14 days for your security.</p>' + contact, 410)

  const member = await db.collection('members').doc(String(link.get('memberId') || '')).get()
  const customerId = String(member.get('stripeCustomerId') || '')
  if (!member.exists || !customerId) return page('We can’t find your payment details', contact, 404)

  const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')
  try {
    // Stripe's billing portal is the right home for this: it shows what they pay,
    // lets them swap the card and retries the outstanding invoice themselves.
    const session = await stripe('/billing_portal/sessions', { customer: customerId, return_url: `${base}/` })
    await ref.set({ openedAt: FieldValue.serverTimestamp() }, { merge: true })
    return Response.redirect(String(session.url), 303)
  } catch (portalError) {
    // Not every account has the portal switched on. The unpaid invoice has its own
    // hosted page which also takes a new card, so fall back to that rather than
    // leaving someone stuck who is actively trying to pay us.
    try {
      const open = await stripe(`/invoices?customer=${encodeURIComponent(customerId)}&status=open&limit=1`) as { data?: { hosted_invoice_url?: string }[] }
      const url = open.data?.[0]?.hosted_invoice_url
      if (url) {
        await ref.set({ openedAt: FieldValue.serverTimestamp(), usedFallback: true }, { merge: true })
        return Response.redirect(url, 303)
      }
    } catch { /* fall through to the apology below */ }
    console.error('fix-card could not open a payment page', portalError)
    return page('We couldn’t open your payment page', contact, 502)
  }
}
