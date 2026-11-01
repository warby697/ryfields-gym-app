import { timingSafeEqual } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// The "stop these emails" link at the bottom of every lead email. The token is a
// random value stored on the lead, so the link cannot be guessed for someone else.
const page = (message: string, status = 200) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ryfields Gym</title></head><body style="margin:0;background:#f4f6ef;font-family:Arial,sans-serif;color:#263019"><div style="max-width:480px;margin:60px auto;padding:0 18px"><div style="background:#fff;border-radius:18px;padding:32px;border-top:6px solid #8cab45"><div style="font-size:13px;font-weight:800;letter-spacing:.12em;color:#6f873c;margin-bottom:16px">RYFIELDS GYM &amp; FITNESS</div><p style="line-height:1.6;margin:0">${message}</p></div></div></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })

export default async (req: Request) => {
  const url = new URL(req.url), id = url.searchParams.get('id') || '', token = url.searchParams.get('t') || ''
  if (!id || !token) return page('That link is not valid.', 400)
  const ref = getFirestore().collection('leads').doc(id), lead = await ref.get()
  const stored = String(lead.get('unsubscribeToken') || '')
  const a = Buffer.from(stored), b = Buffer.from(token)
  if (!lead.exists || !stored || a.length !== b.length || !timingSafeEqual(a, b)) return page('That link is not valid.', 400)
  await ref.update({ optedOut: true, optedOutAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
  return page("Done. You won't get any more emails from us about joining. Sorry to have bothered you.")
}
