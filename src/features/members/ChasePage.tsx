import { CheckCheck, MessageCircle, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { httpsCallable } from '../../lib/netlifyFunctions'
import { functions } from '../../lib/firebase'

// The people worth a word, with the message ready to go.
//
// Paul sends these from his own phone rather than the app sending them, so the
// replies land with him and he answers them himself. Tapping the button opens
// WhatsApp with the message already typed: he reads it, changes it if he wants,
// and sends. Anyone he has spoken to drops off the list for a month.

type Row = {
  id: string; group: string; name: string; memberNumber: string; status: string
  bounces?: number; lastBounceOn?: string | null; tidyOnly?: boolean
  email: string; whatsapp: string | null; phone: string
  joinedOn: string | null; lastVisitOn: string | null; visits: number
  payingSince: number | null; isYoungPerson: boolean; message: string
}

const SUBJECTS: Record<string, string> = {
  payment_stuck: 'Your Ryfields Gym payment',
  card_problem: 'Your Ryfields Gym card payment',
  new_not_been: 'Fancy getting started this week?',
  quiet: 'Everything alright?',
  never_been: 'Your Ryfields Gym membership',
  unfinished: 'Did you still want to join?',
}

const GROUPS: Array<{ id: string; title: string; blurb: string }> = [
  { id: 'payment_stuck', title: 'Payments stuck', blurb: 'Bounced more than once, or bounced and not sorted itself out in ten days. A single recent bounce is left out of this list, because the bank usually retries and fixes it on its own.' },
  { id: 'card_problem', title: 'Card needs replacing', blurb: 'Paying by card and it has stopped working, which is normally an expired card. They need a link to put a new one on.' },
  { id: 'new_not_been', title: 'New and not been in yet', blurb: 'Joined in the last eight weeks and never scanned in. This is the group worth your time: a first visit in the first fortnight is what makes somebody stay.' },
  { id: 'quiet', title: 'Gone quiet', blurb: 'Were coming in, then stopped more than three weeks ago. Still paying.' },
  { id: 'never_been', title: 'Paying but never been in', blurb: 'Paying members who have not scanned in once since check-in started. The biggest group, and where the cancellations come from.' },
  { id: 'unfinished', title: 'Never finished signing up', blurb: 'Made an account, never chose a membership, never bought anything, and no sign of a second record for them. Nothing has been charged.' },
  { id: 'tidy_up', title: 'Worth tidying, not messaging', blurb: 'Empty records that look like a second account for somebody who already has one, plus test accounts. Nobody to chase here, but worth merging or deleting so your numbers are honest.' },
]

export function ChasePage() {
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<string>('new_not_been')
  const [saving, setSaving] = useState('')
  const [note, setNote] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState('')
  const [sent, setSent] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    setBusy(true); setError('')
    try {
      const { data } = await httpsCallable<Record<string, never>, { rows: Row[] }>(functions, 'chaseList')({})
      setRows(data.rows || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That list could not be loaded just now.')
    } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function emailThem(row: Row) {
    setSaving(row.id)
    try {
      const { data } = await httpsCallable<{ memberId: string; message: string; subject: string }, { sentTo: string }>(functions, 'sendChaseEmail')({
        memberId: row.id,
        message: note[`msg-${row.id}`] ?? row.message,
        subject: SUBJECTS[row.group] || 'A quick word from Ryfields Gym',
      })
      setSent({ ...sent, [row.id]: data.sentTo })
      window.setTimeout(() => setRows(current => current.filter(r => r.id !== row.id)), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That email could not be sent just now.')
    } finally { setSaving('') }
  }

  async function chased(row: Row, outcome: 'messaged' | 'spoke_to_them' | 'no_answer' | 'leave_them') {
    setSaving(row.id)
    try {
      await httpsCallable(functions, 'markChased')({ memberId: row.id, outcome, note: note[row.id] || undefined })
      setRows(current => current.filter(r => r.id !== row.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That could not be saved just now.')
    } finally { setSaving('') }
  }

  const byGroup = useMemo(() => {
    const map = new Map<string, Row[]>()
    for (const row of rows) {
      if (!map.has(row.group)) map.set(row.group, [])
      map.get(row.group)!.push(row)
    }
    return map
  }, [rows])

  return <>
    <header className="page-head">
      <div>
        <p className="eyebrow">Members</p>
        <h1>Who needs a word</h1>
        <p>Tap WhatsApp and the message opens on your phone, ready to read and send. Anyone you deal with drops off this list for a month.</p>
      </div>
      <button className="secondary" onClick={() => void load()} disabled={busy}><RefreshCw/> {busy ? 'Looking…' : 'Refresh'}</button>
    </header>
    <p className="field-hint chase-tip">Tapping WhatsApp opens whichever WhatsApp your phone chooses, and if that is your personal one the member gets a message from your own number. On Android, pick WhatsApp Business in the chooser and tell it to always use that. On an iPhone there is no chooser, so use <strong>Copy message</strong> and paste it into WhatsApp Business yourself.</p>
    {error && <p className="form-error">{error}</p>}
    {busy && !rows.length && <p className="muted">Working out who to chase…</p>}

    {GROUPS.map(group => {
      const list = byGroup.get(group.id) || []
      const isOpen = open === group.id
      return <article className="panel chase-group" key={group.id}>
        <button className="chase-group-head" onClick={() => setOpen(isOpen ? '' : group.id)}>
          <div><h2>{group.title}</h2><p>{group.blurb}</p></div>
          <strong className={list.length ? 'chase-count' : 'chase-count none'}>{list.length}</strong>
        </button>
        {isOpen && (list.length
          ? <ul className="chase-list">{list.map(row => <li key={row.id}>
              <div className="chase-who">
                <strong>{row.name}</strong>
                <span className="fam-ref">{row.memberNumber}</span>
                {row.isYoungPerson && <span className="fam-fact">on someone else’s account: message the member who pays</span>}
              </div>
              <div className="fam-meta">
                {row.joinedOn && <span className="fam-fact">joined {row.joinedOn}</span>}
                {row.lastVisitOn ? <span className="fam-fact">last in {row.lastVisitOn}</span> : <span className="fam-fact">never been in</span>}
                {row.payingSince !== null && <span className="fam-fact">paying {row.payingSince} days</span>}
                {Number(row.bounces) > 0 && <span className="fam-pill wait">{row.bounces} bounced {Number(row.bounces) === 1 ? 'payment' : 'payments'}{row.lastBounceOn ? `, last ${row.lastBounceOn}` : ''}</span>}
              </div>
              {row.tidyOnly
                ? <p className="field-hint">Nothing to send. Check whether this is the same person as another record, then merge or delete it.</p>
                : <textarea className="chase-message" defaultValue={row.message}
                onChange={event => setNote({ ...note, [`msg-${row.id}`]: event.target.value })}/>}
              <div className="chase-actions">
                {row.tidyOnly ? null : row.whatsapp
                  ? <a className="primary" target="_blank" rel="noreferrer"
                      href={`https://wa.me/${row.whatsapp}?text=${encodeURIComponent(note[`msg-${row.id}`] ?? row.message)}`}
                      onClick={() => setNote({ ...note, [row.id]: 'Messaged on WhatsApp' })}><MessageCircle/> WhatsApp</a>
                  : <span className="fam-fact">No mobile on file{row.phone ? ` (${row.phone} is not a mobile)` : ''}</span>}
                {!row.tidyOnly && <button className="secondary compact" onClick={() => { void navigator.clipboard?.writeText(note[`msg-${row.id}`] ?? row.message); setCopied(row.id) }}>{copied === row.id ? 'Copied' : 'Copy message'}</button>}
                {row.tidyOnly ? null : row.email
                  ? <button className={row.whatsapp ? 'secondary compact' : 'primary'} disabled={saving === row.id || Boolean(sent[row.id])}
                      onClick={() => void emailThem(row)}>{sent[row.id] ? `Sent to ${sent[row.id]}` : saving === row.id ? 'Sending…' : 'Send email'}</button>
                  : <span className="fam-fact">No email address either</span>}
                <button className="secondary compact" disabled={saving === row.id} onClick={() => void chased(row, 'messaged')}><CheckCheck/> Done</button>
                <button className="secondary compact" disabled={saving === row.id} onClick={() => void chased(row, 'leave_them')}>Leave them</button>
              </div>
            </li>)}</ul>
          : <p className="muted">Nobody in this group. Either they are all sorted or you have spoken to them in the last month.</p>)}
      </article>
    })}
  </>
}
