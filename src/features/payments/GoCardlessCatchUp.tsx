import { useState } from 'react'
import { auth } from '../../lib/firebase'

// Staff tool: finds Direct Debit customers the app could not tie to a member, matches them by email,
// and shows who has a failed or cancelled Direct Debit. "Check" changes nothing. "Link" saves the links
// and payment history. It never changes a membership status and never emails anyone.

type Row = { customerId: string; goCardlessName: string; email: string | null; matchedTo: string | null; memberStatus: string | null; how: string | null; payments: number; lastPayment: { status: string; chargeDate: string | null; amountMinor: number } | null; mandates: string[]; needsChasing: boolean }
type MatchReply = { error?: string; total: number; next: number | null; rows: Row[] }
type DatesReply = { error?: string; remaining: number; filled: number }

async function call<T>(payload: unknown): Promise<T> {
  const token = await auth.currentUser?.getIdToken()
  const res = await fetch('/.netlify/functions/gocardless-catchup', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || 'That did not work. Please try again.')
  return data as T
}

export function GoCardlessCatchUp() {
  const [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [applied, setApplied] = useState(false)

  async function run(apply: boolean) {
    setBusy(true); setMsg(''); setRows([]); setApplied(apply)
    try {
      let offset: number | null = 0, all: Row[] = [], total = 0
      while (offset !== null) {
        const r: MatchReply = await call<MatchReply>({ task: 'match', apply, offset, limit: 6 })
        all = [...all, ...r.rows]; total = r.total; setRows(all); offset = r.next
        setMsg(`Checked ${all.length} of ${total}…`)
      }
      setMsg(`${apply ? 'Linked and saved' : 'Checked'} ${all.length} Direct Debit customers. ${all.filter(r => !r.matchedTo).length} could not be matched to a member.`)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That did not work.') } finally { setBusy(false) }
  }

  async function fixDates() {
    setBusy(true); setMsg('')
    try {
      let left = 1, filled = 0
      while (left > 0) {
        const r: DatesReply = await call<DatesReply>({ task: 'dates', apply: true, limit: 30 })
        left = r.remaining; filled += r.filled; setMsg(`Filling in charge dates… ${left} to go.`)
      }
      setMsg(`Done. Real charge dates added to ${filled} Direct Debit payments.`)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'That did not work.') } finally { setBusy(false) }
  }

  const chase = rows.filter(r => r.needsChasing)
  return <article className="panel gc-catchup">
    <p className="eyebrow">Direct Debit check</p>
    <h2>Direct Debits the app could not match</h2>
    <p>Some members were never linked to their GoCardless Direct Debit, so their payments and failures were missed. This matches them by email address. Checking changes nothing. It never changes a membership or emails anyone.</p>
    <div className="gc-actions">
      <button className="secondary" disabled={busy} onClick={() => void run(false)}>Check only</button>
      <button className="primary" disabled={busy || !rows.length || applied} onClick={() => void run(true)}>Link them and save their payments</button>
      <button className="secondary" disabled={busy} onClick={() => void fixDates()}>Fix Direct Debit charge dates</button>
    </div>
    {msg && <div className="notice" role="status">{msg}</div>}
    {chase.length > 0 && <div className="gc-chase"><h3>Needs chasing ({chase.length})</h3>{chase.map(r => <p key={r.customerId}><strong>{r.matchedTo || r.goCardlessName || r.customerId}</strong>{r.email ? ` · ${r.email}` : ''} · last payment {r.lastPayment?.status.replace(/_/g, ' ') || 'none'}{r.lastPayment?.chargeDate ? ` on ${r.lastPayment.chargeDate}` : ''}{r.mandates.length ? ` · Direct Debit ${r.mandates.join(', ')}` : ''}</p>)}</div>}
    {rows.length > 0 && <div className="gc-rows">{rows.map(r => <p key={r.customerId} className={r.matchedTo ? '' : 'gc-unmatched'}><strong>{r.goCardlessName || 'Unknown'}</strong>{r.email ? ` · ${r.email}` : ''}<br /><small>{r.matchedTo ? `Matched to ${r.matchedTo}` : 'No member with that email'}{r.memberStatus ? ` (${r.memberStatus})` : ''} · {r.payments} payments{r.lastPayment ? ` · last ${r.lastPayment.status.replace(/_/g, ' ')}` : ''}</small></p>)}</div>}
  </article>
}
