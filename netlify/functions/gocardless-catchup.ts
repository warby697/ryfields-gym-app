import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { linkMemberToCustomer, matchMemberForCustomer, type GcCustomer } from '../../functions/lib/shared/gcMatch.js'

// Staff-only catch-up for Direct Debits the app could not tie to a member.
//   task "match": for the GoCardless customers whose payments were dropped, find the member by email,
//                 and (when apply is true) link them and save their payment history. Always returns who
//                 needs chasing (a failed or cancelled Direct Debit). It never changes a membership status
//                 and never sends an email: it only links, records payments, and reports.
//   task "dates": fills in the real charge date on Direct Debit payments that only have the event time.
// Both work in small batches (offset/limit) so a run stays inside the function time limit.

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function gc<T = any>(path: string): Promise<T | null> {
  const token = process.env.GOCARDLESS_ACCESS_TOKEN?.trim()
  if (!token) return null
  const environment = token.startsWith('live_') ? 'live' : token.startsWith('sandbox_') ? 'sandbox' : String(process.env.GOCARDLESS_ENVIRONMENT || 'live').trim().toLowerCase()
  const base = environment === 'live' ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' } })
  return res.ok ? await res.json() as T : null
}

type GcPayment = { id: string; amount: number; currency?: string; status: string; charge_date?: string; created_at?: string; description?: string }
const BAD_PAYMENT = ['failed', 'charged_back', 'cancelled', 'customer_approval_denied']
const BAD_MANDATE = ['cancelled', 'failed', 'expired']

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  const bearer = req.headers.get('authorization') || ''
  if (!bearer.startsWith('Bearer ')) return json({ error: 'Sign-in is required.' }, 401)
  try {
    const user = await getAuth().verifyIdToken(bearer.slice(7), true)
    if (!['admin', 'staff'].includes(String(user.role))) return json({ error: 'Staff only.' }, 403)
  } catch { return json({ error: 'Sign-in is required.' }, 401) }
  if (!process.env.GOCARDLESS_ACCESS_TOKEN) return json({ error: 'GoCardless is not connected on this site.' }, 503)

  const body = await req.json().catch(() => ({})) as { task?: string; apply?: boolean; offset?: number; limit?: number }
  const db = getFirestore(), apply = body.apply === true, offset = Math.max(0, Number(body.offset) || 0)

  if (body.task === 'dates') {
    const limit = Math.min(40, Math.max(1, Number(body.limit) || 30))
    const all = (await db.collection('payments').where('provider', '==', 'gocardless').get()).docs.filter(d => !d.get('chargeDate'))
    const batch = all.slice(0, limit)
    let filled = 0
    for (const d of batch) {
      const p = await gc<{ payments?: GcPayment }>(`/payments/${d.id}`)
      const date = p?.payments?.charge_date
      if (date && apply) { await d.ref.set({ chargeDate: date }, { merge: true }); filled++ } else if (date) filled++
      else await d.ref.set({ chargeDate: 'unknown' }, { merge: true }) // gone from GoCardless: do not keep retrying it
    }
    return json({ task: 'dates', checked: batch.length, filled, remaining: Math.max(0, all.length - batch.length), applied: apply })
  }

  // match
  const limit = Math.min(10, Math.max(1, Number(body.limit) || 6))
  const events = await db.collection('paymentEvents').where('provider', '==', 'gocardless').where('matched', '==', false).get()
  const customers = [...new Set(events.docs.map(d => String(d.get('customerId') || '')).filter(Boolean))].sort()
  const batch = customers.slice(offset, offset + limit)
  const rows: unknown[] = []
  for (const customerId of batch) {
    const c = (await gc<{ customers?: GcCustomer }>(`/customers/${customerId}`))?.customers
    const name = c ? `${c.given_name || ''} ${c.family_name || ''}`.trim() : ''
    const found = c ? await matchMemberForCustomer(db, { ...c, id: customerId }) : null
    const payments = (await gc<{ payments?: GcPayment[] }>(`/payments?customer=${customerId}&limit=100`))?.payments || []
    const mandates = (await gc<{ mandates?: Array<{ id: string; status: string }> }>(`/mandates?customer=${customerId}&limit=20`))?.mandates || []
    const latest = [...payments].sort((a, b) => String(b.charge_date || b.created_at).localeCompare(String(a.charge_date || a.created_at)))[0]
    const member = found?.member || null
    const chase = Boolean(latest && BAD_PAYMENT.includes(latest.status)) || (mandates.length > 0 && mandates.every(m => BAD_MANDATE.includes(m.status)))
    if (apply && member) {
      await linkMemberToCustomer(member, customerId, found!.how || 'email')
      for (const p of payments) {
        await db.collection('payments').doc(p.id).set({
          provider: 'gocardless', method: 'gocardless', providerPaymentId: p.id, memberId: member.id,
          memberName: `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim(), amountMinor: p.amount, currency: p.currency || 'GBP',
          status: p.status, chargeDate: p.charge_date || null, providerCreatedAt: p.created_at || null, catchUp: true, updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true })
      }
    }
    rows.push({
      customerId, goCardlessName: name, email: c?.email || null, matchedTo: member ? `${member.get('firstName')} ${member.get('lastName')} (${member.get('memberNumber') || 'no number'})` : null,
      memberStatus: member ? String(member.get('membershipStatus') || '') : null, how: found?.how || null, payments: payments.length,
      lastPayment: latest ? { status: latest.status, chargeDate: latest.charge_date || null, amountMinor: latest.amount } : null,
      mandates: mandates.map(m => m.status), needsChasing: chase,
    })
  }
  return json({ task: 'match', applied: apply, offset, processed: batch.length, total: customers.length, next: offset + batch.length < customers.length ? offset + batch.length : null, rows })
}
