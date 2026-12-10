import { FileUp, LayoutGrid, Link2, List, MessageCircle, Phone, Plus, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { httpsCallable } from '../../lib/netlifyFunctions'
import { functions } from '../../lib/firebase'
import { useAuth } from '../auth/AuthProvider'
import { usePrices } from '../../lib/prices'

// People who asked about joining and are not members yet. Leads arrive from the
// Facebook/Instagram form on their own; staff can also add one by hand (a phone
// enquiry, someone at the desk). Work down "New" first.

type Status = 'new' | 'contacted' | 'booked' | 'trial' | 'joined' | 'lost'
type Lead = {
  id: string; firstName: string; lastName: string; email: string; phone: string; whatsapp: string | null
  goal: string; source: string; campaign: string; adName: string; status: Status
  notes: Array<{ at: number; by: string; text: string }>; optedOut: boolean; repeatEnquiries: number
  alreadyMemberId: string | null; createdAt: number | null; lastContactedAt: number | null
  followUpStep: number; followUpFailures: number; joinedMemberNumber: string | null
  keenness: '' | 'hot' | 'warm' | 'cold'; bestTime: string; area?: string; nearby?: boolean | null
  joinRef: string; archived?: boolean; nextCallAt: number | null; trialEndsAt: number | null; lastCalledAt: number | null; callAttempts: number; visitAt: number | null
}
type Outcome = 'no_answer' | 'callback' | 'booked' | 'starting_trial' | 'not_interested'

const TABS: Array<{ id: Status | 'all' | 'tocall' | 'archived'; label: string }> = [
  { id: 'tocall', label: 'To call' }, { id: 'new', label: 'New' }, { id: 'contacted', label: 'Contacted' }, { id: 'booked', label: 'Booked' },
  { id: 'trial', label: 'On trial' }, { id: 'joined', label: 'Joined' }, { id: 'lost', label: 'Lost' }, { id: 'all', label: 'All' }, { id: 'archived', label: 'Marketing list' },
]
const NEXT: Partial<Record<Status, Array<{ to: Status; label: string }>>> = {
  new: [{ to: 'contacted', label: 'Contacted' }, { to: 'lost', label: 'Not interested' }],
  contacted: [{ to: 'booked', label: 'Booked in' }, { to: 'lost', label: 'Not interested' }],
  booked: [{ to: 'trial', label: 'Started trial' }, { to: 'contacted', label: 'No show' }, { to: 'lost', label: 'Not interested' }],
  trial: [{ to: 'joined', label: 'Joined' }, { to: 'lost', label: 'Not interested' }],
  lost: [{ to: 'new', label: 'Reopen' }],
}

const ago = (at: number | null) => {
  if (!at) return ''
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000))
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}
// Whoever's time has come: open, not asked to stop, next call date passed. Same rule the backend uses.
const isDue = (lead: Lead, now: number) => !lead.archived && Boolean(lead.nextCallAt) && (lead.nextCallAt as number) <= now && !['joined', 'lost'].includes(lead.status) && !lead.optedOut
// The keenest go first, people just having a look last; within each group, whoever has waited longest.
// Someone who lives a fair way off drops one place: they rarely keep coming.
const keenRank = (lead: Lead) => ({ hot: 0, warm: 1, '': 2, cold: 3 }[lead.keenness] ?? 2) + (lead.nearby === false ? 1 : 0)
const KEEN_LABEL: Record<string, string> = { hot: 'Very keen: wants to start this week', warm: 'Keen: within the next month', cold: 'Just having a look' }
const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
// One line telling the caller why this person is on the list and what to say.
function callReason(lead: Lead, now: number): string {
  if (lead.status === 'trial') return lead.trialEndsAt && lead.trialEndsAt > now ? `On their free week, which ends ${day(lead.trialEndsAt)}. Ask how it is going and if they would like to join.` : 'Their free week has finished. Ask how it went and if they would like to join.'
  if (lead.status === 'booked') return 'Booked in for a visit. Ask how it went.'
  if (lead.status === 'contacted') return 'You agreed to call them back.'
  if (lead.callAttempts > 0) return `Tried ${lead.callAttempts} time${lead.callAttempts === 1 ? '' : 's'} already with no answer. Try again.`
  return `New enquiry ${ago(lead.createdAt)}. Say hello, ask what they are after, and get a look round booked or send the join link.`
}
const hello = (lead: Lead) => `Hi ${lead.firstName}, it's Paul from Ryfields Gym.\n\nThanks for your interest in joining us.\n\nWhen's a good time to pop in and have a look round?\n\nOr would you prefer a quick call?`
// Where this person is on the way from enquiry to member, and what to do next.
function stageOf(lead: Lead, now: number): { n: number; name: string; next: string } {
  if (lead.status === 'joined') return { n: 5, name: 'Joined', next: 'Nothing more to do.' }
  if (lead.status === 'lost') return { n: 0, name: 'Not interested', next: 'Reopen them if they get back in touch.' }
  if (lead.status === 'trial') return { n: 4, name: 'On a free week', next: callReason(lead, now) }
  if (lead.status === 'booked') return { n: 3, name: 'Booked a visit', next: `${lead.visitAt ? `Visit ${visitLabel(lead.visitAt)}. ` : 'No visit time set yet. '}Afterwards ask how it went and send the join link.` }
  if (lead.status === 'contacted') return { n: 2, name: 'In touch', next: 'Get a visit booked.' }
  if (lastWhatsApp(lead) > 0 && lead.callAttempts === 0) return { n: 2, name: 'Messaged', next: 'Waiting for a reply. Ring or message again later.' }
  if (lead.callAttempts > 0) return { n: 2, name: 'Tried ringing', next: callReason(lead, now) }
  return { n: 1, name: 'New enquiry', next: 'Message them on WhatsApp or ring them.' }
}

// Messaged is only recorded when you say so, as a note, so tapping WhatsApp just to look does not count.
const WHATSAPPED = 'WhatsApped'
const lastWhatsApp = (lead: Lead) => lead.notes.filter(n => n.text === WHATSAPPED).reduce((latest, n) => Math.max(latest, n.at), 0)
// When a look round is booked for, e.g. Fri 20 Nov, 5:15 pm.
const visitLabel = (at: number) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
const pad = (n: number) => String(n).padStart(2, '0')
const toInput = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` }
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
const whatsAppLabel = (at: number) => sameDay(at, Date.now()) ? 'WhatsApped today' : `WhatsApped ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
const joinMessage = (lead: Lead, deposit: string) => `Hi ${lead.firstName}, it's Paul from Ryfields Gym. You can join here for ${deposit} today, then nothing more until 5 January: https://ryfieldsgym.com/join/?r=${encodeURIComponent(lead.joinRef)}`

// A laptop-sized screen gets the board; a phone keeps the list.
function useWide(px = 1100) {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(`(min-width:${px}px)`).matches)
  useEffect(() => {
    const query = window.matchMedia(`(min-width:${px}px)`)
    const change = () => setWide(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [px])
  return wide
}
const COLUMNS: Array<{ id: Status; label: string }> = [{ id: 'new', label: 'New' }, { id: 'contacted', label: 'In touch' }, { id: 'booked', label: 'Booked' }, { id: 'trial', label: 'Free week' }, { id: 'joined', label: 'Joined' }]

export function LeadsPage() {
  const { text: priceText, prices } = usePrices(), deposit = priceText(prices.depositMinor)
  const { role } = useAuth()
  const [leads, setLeads] = useState<Lead[]>([])
  const [tab, setTab] = useState<Status | 'all' | 'tocall' | 'archived'>('tocall')
  const [callback, setCallback] = useState('')
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState('')
  const [error, setError] = useState('')
  // A short confirmation after something is saved, so a tap never looks like it did nothing.
  const [flash, setFlash] = useState('')
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 7000); return () => window.clearTimeout(timer) }, [flash])
  const [note, setNote] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ firstName: '', lastName: '', phone: '', email: '', goal: '' })
  const [auto, setAuto] = useState<{ enabled: boolean; offer: string; smsReady: boolean; texts: string[]; retention?: boolean } | null>(null)
  const [offer, setOffer] = useState('')
  const [autoMessage, setAutoMessage] = useState('')
  const [importNote, setImportNote] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const wide = useWide()
  const [viewPref, setViewPref] = useState<'board' | 'list' | null>(null)
  const view = wide ? (viewPref || 'board') : 'list'
  const [selectedId, setSelectedId] = useState('')
  const [showLost, setShowLost] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [visitFor, setVisitFor] = useState<{ id: string; how: 'call' | 'status' | 'time' } | null>(null)
  const [visitValue, setVisitValue] = useState('')

  // A quiet refresh (silent) keeps the screen steady, so the board stays in step with the phone.
  const load = useCallback(async (silent = false) => {
    if (!silent) { setBusy(true); setError('') }
    try {
      const { data } = await httpsCallable<Record<string, never>, { leads: Lead[] }>(functions, 'listLeads')({})
      setLeads(data.leads || [])
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'The leads could not be loaded just now.')
    } finally { if (!silent) setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(true) }, 45000)
    const back = () => { if (document.visibilityState === 'visible') void load(true) }
    document.addEventListener('visibilitychange', back)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [load])
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedId('') }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])
  useEffect(() => {
    if (role !== 'admin') return
    httpsCallable<Record<string, never>, { enabled: boolean; offer: string; smsReady: boolean; texts: string[]; retention?: boolean }>(functions, 'getLeadSettings')({})
      .then(({ data }) => { setAuto(data); setOffer(data.offer) }).catch(() => setAuto(null))
  }, [role])

  async function saveAuto(change: { enabled?: boolean; offer?: string; retention?: boolean }) {
    setSaving('auto'); setError(''); setAutoMessage('')
    try {
      await httpsCallable(functions, 'setLeadSettings')(change)
      setAuto(current => current ? { ...current, ...change } : current)
      setAutoMessage(change.retention === true ? 'Member check-in emails are on.' : change.retention === false ? 'Member check-in emails are off.' : change.enabled === true ? 'Automatic emails are on.' : change.enabled === false ? 'Automatic emails are off.' : 'Offer saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That setting could not be saved.')
    } finally { setSaving('') }
  }

  async function preview() {
    setSaving('preview'); setError(''); setAutoMessage('')
    try {
      const { data } = await httpsCallable<Record<string, never>, { sentTo: string }>(functions, 'previewLeadEmails')({})
      setAutoMessage(`Sent the 4 preview emails to ${data.sentTo}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The preview could not be sent.')
    } finally { setSaving('') }
  }

  const now = Date.now()
  const due = useMemo(() => leads.filter(lead => isDue(lead, Date.now())).sort((a, b) => Number(sameDay(lastWhatsApp(a), Date.now())) - Number(sameDay(lastWhatsApp(b), Date.now())) || keenRank(a) - keenRank(b) || (a.nextCallAt || 0) - (b.nextCallAt || 0)), [leads])
  const messagedToday = due.filter(lead => sameDay(lastWhatsApp(lead), Date.now())).length
  const counts = useMemo(() => {
    const result: Record<string, number> = { all: 0, tocall: due.length, archived: 0 }
    for (const lead of leads) { if (lead.archived) { result.archived++; continue } result.all++; result[lead.status] = (result[lead.status] || 0) + 1 }
    return result
  }, [leads, due])
  const shown = tab === 'tocall' ? due : tab === 'archived' ? leads.filter(lead => lead.archived) : leads.filter(lead => !lead.archived && (tab === 'all' || lead.status === tab))

  async function logCall(lead: Lead, outcome: Outcome, days?: number) {
    setSaving(lead.id); setError(''); setCallback('')
    try {
      const { data } = await httpsCallable<unknown, { note?: string }>(functions, 'logCall')({ id: lead.id, outcome, days })
      setFlash(`${lead.firstName}: ${data?.note || 'saved'}`)
      setSelectedId('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That call could not be saved.')
    } finally { setSaving('') }
  }

  async function update(lead: Lead, change: { status?: Status; note?: string; optedOut?: boolean; visitAt?: number | null; archived?: boolean }) {
    setSaving(lead.id); setError('')
    try {
      await httpsCallable(functions, 'updateLead')({ id: lead.id, ...change })
      if (change.note) setNote(current => ({ ...current, [lead.id]: '' }))
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That change could not be saved.')
    } finally { setSaving('') }
  }

  function openVisit(lead: Lead, how: 'call' | 'status' | 'time') {
    setVisitFor({ id: lead.id, how }); setVisitValue(lead.visitAt ? toInput(lead.visitAt) : '')
  }
  // Booking a visit always asks for the day and time, so the card can say when it is.
  async function saveVisit(lead: Lead) {
    const at = new Date(visitValue).getTime()
    if (!visitFor || !Number.isFinite(at)) return
    setSaving(lead.id); setError('')
    try {
      if (visitFor.how === 'call') await httpsCallable(functions, 'logCall')({ id: lead.id, outcome: 'booked' })
      await httpsCallable(functions, 'updateLead')({ id: lead.id, ...(visitFor.how === 'status' ? { status: 'booked' } : {}), visitAt: at })
      setVisitFor(null)
      setFlash(`${lead.firstName}: look round booked for ${visitLabel(at)}.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That booking could not be saved.')
    } finally { setSaving('') }
  }

  // Remember that the lead was messaged. Once a day is enough, so the notes do not fill up.
  function markWhatsApped(lead: Lead) {
    if (sameDay(lastWhatsApp(lead), Date.now())) return
    void update(lead, { note: WHATSAPPED })
  }

  // Meta's downloads are sometimes UTF-16 (tab separated), so look at the first bytes.
  async function importFile(file: File) {
    setSaving('import'); setError(''); setImportNote('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
      const text = new TextDecoder(encoding).decode(bytes)
      const { data } = await httpsCallable<{ text: string }, { added: number; alreadyHad: number; skipped: number }>(functions, 'importLeads')({ text })
      setImportNote(`Added ${data.added} new ${data.added === 1 ? 'lead' : 'leads'}. ${data.alreadyHad} already here${data.skipped ? `, ${data.skipped} skipped because they had no name or contact details` : ''}.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file could not be imported.')
    } finally { setSaving(''); if (fileInput.current) fileInput.current.value = '' }
  }

  async function add() {
    setSaving('add'); setError('')
    try {
      await httpsCallable(functions, 'addLead')({ ...form, email: form.email || undefined, phone: form.phone || undefined, lastName: form.lastName || undefined, goal: form.goal || undefined })
      setForm({ firstName: '', lastName: '', phone: '', email: '', goal: '' }); setAdding(false); setTab('new')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That lead could not be added.')
    } finally { setSaving('') }
  }

  const autoPanel = auto && <article className="panel leads-auto">
    <div className="leads-auto-head">
      <div>
        <h2>Automatic follow-ups</h2>
        <p className="field-hint">Each new lead gets 4 emails: within a minute of the advert, then the next day, day 3 and day 7. Leads with a UK mobile also get a text straight away and the next day (every step if there is no email). Every message links to the join page. They stop as soon as you mark the lead as Contacted or anything further on.</p>
      </div>
      <span className={auto.enabled ? 'fam-pill ok' : 'fam-pill wait'}>{auto.enabled ? 'On' : 'Off'}</span>
    </div>
    <div className="leads-row lead-note-form">
      <input aria-label="What the lead is offered" placeholder="What are they being offered?" value={offer} onChange={e => setOffer(e.target.value)}/>
      <button className="secondary compact" disabled={saving === 'auto' || offer.trim().length < 3 || offer.trim() === auto.offer} onClick={() => void saveAuto({ offer: offer.trim() })}>Save offer</button>
    </div>
    <div className="leads-row">
      <button className="secondary" disabled={saving === 'preview'} onClick={() => void preview()}>{saving === 'preview' ? 'Sending…' : 'Email me a preview'}</button>
      <button className={auto.enabled ? 'secondary' : 'primary'} disabled={saving === 'auto'} onClick={() => void saveAuto({ enabled: !auto.enabled })}>{auto.enabled ? 'Turn off' : 'Turn on'}</button>
    </div>
    {autoMessage && <p className="field-hint">{autoMessage}</p>}
    <p className="field-hint">Texts: {auto.smsReady ? 'ready to send.' : 'not set up yet, so only emails go out. Needs a Twilio account.'}</p>
    <details className="leads-texts">
      <summary>See the text wording</summary>
      {auto.texts.map((text, index) => <p className="lead-note" key={index}><strong>Text {index + 1}</strong><br/>{text}</p>)}
    </details>
  </article>

  const selected = leads.find(lead => lead.id === selectedId) || null
  const boardColumns: Array<{ id: Status | 'archived'; label: string }> = [...COLUMNS, ...(showLost ? [{ id: 'lost' as Status, label: 'Not interested' }] : []), ...(showArchived ? [{ id: 'archived' as const, label: 'Marketing list' }] : [])]
  const boardLeads = (status: Status | 'archived') => leads.filter(lead => status === 'archived' ? lead.archived : !lead.archived && lead.status === status)
    .sort((a, b) => (status === 'booked' ? (a.visitAt || 9e15) - (b.visitAt || 9e15) : status === 'new' ? Number(sameDay(lastWhatsApp(a), Date.now())) - Number(sameDay(lastWhatsApp(b), Date.now())) : 0) || (b.createdAt || 0) - (a.createdAt || 0))
  const stamp = (at: number) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  // Everything that has happened to this lead, newest first, for the side panel.
  const timeline = (lead: Lead) => <div className="lead-timeline">
    {[...lead.notes].sort((a, b) => b.at - a.at).map(n => <p className="lead-note" key={`${n.at}-${n.text}`}><strong>{stamp(n.at)}</strong> · {n.by.split('@')[0]}<br/>{n.text === WHATSAPPED ? 'Messaged on WhatsApp' : n.text}</p>)}
    {lead.createdAt && <p className="lead-note"><strong>{stamp(lead.createdAt)}</strong> · Enquiry arrived{lead.source === 'meta' ? ' from the Facebook advert' : ''}</p>}
  </div>

  const renderLead = (lead: Lead, panel = false) => {
    const showCall = panel || tab === 'tocall', showStatus = panel || tab !== 'tocall'
    return <>
      <div className="lead-who">
        <strong>{lead.firstName} {lead.lastName}</strong>
        <span className="fam-fact">{lead.source === 'meta' ? 'Facebook/Instagram' : 'added by hand'}{lead.createdAt ? `, ${ago(lead.createdAt)}` : ''}</span>
        {lead.nearby === false && <span className="fam-pill">Lives a fair way off{lead.area ? `: ${lead.area}` : ''}</span>}{lead.keenness && <span className={lead.keenness === 'hot' ? 'fam-pill ok' : lead.keenness === 'cold' ? 'fam-pill' : 'fam-pill wait'}>{KEEN_LABEL[lead.keenness]}</span>}
        {lead.status === 'joined' && lead.joinedMemberNumber && <span className="fam-pill ok">joined as {lead.joinedMemberNumber}</span>}
        {lead.status === 'booked' && <span className={lead.visitAt ? 'fam-pill ok' : 'fam-pill wait'}>{lead.visitAt ? `Booked for ${visitLabel(lead.visitAt)}` : 'Booked, no time set'}</span>}
        {lead.followUpStep > 0 && <span className="fam-pill ok">auto messages sent {lead.followUpStep} of 4</span>}
        {lead.followUpFailures > 0 && <span className="fam-pill wait">an auto email failed</span>}
        {lead.repeatEnquiries > 0 && <span className="fam-pill wait">asked again {lead.repeatEnquiries}x</span>}
        {lead.alreadyMemberId && <span className="fam-pill wait">email matches an existing member</span>}
        {lead.optedOut && <span className="fam-pill wait">asked us to stop</span>}
        {lead.archived && <span className="fam-pill">marketing list</span>}
        {lastWhatsApp(lead) > 0 && <span className={sameDay(lastWhatsApp(lead), Date.now()) ? 'fam-pill ok' : 'fam-pill'}>{whatsAppLabel(lastWhatsApp(lead))}</span>}
      </div>
      <div className="fam-meta">
        {lead.goal && <span className="fam-fact">goal: {lead.goal}</span>}
        {lead.bestTime && <span className="fam-fact">best time to call: {lead.bestTime}</span>}
        {lead.phone && <span className="fam-fact">{lead.phone}</span>}
        {lead.email && <span className="fam-fact">{lead.email}</span>}
        {lead.campaign && <span className="fam-fact">{lead.campaign}</span>}
      </div>
      {(() => { const stage = stageOf(lead, now); return <p className="lead-reason"><strong>{stage.n > 0 ? `Step ${stage.n} of 5: ` : ''}{stage.name}.</strong> {stage.next}</p> })()}
      {panel ? null : lead.notes.filter(n => n.text !== WHATSAPPED).map(n => <p className="lead-note" key={n.at}>{new Date(n.at).toLocaleDateString('en-GB')} · {n.by}: {n.text}</p>)}
      {showCall && <div className="lead-call">
        {lead.phone ? <a className="primary lead-call-button" href={`tel:${lead.phone.replace(/\s/g, '')}`}><Phone/> Call {lead.firstName}</a> : <span className="fam-fact">No phone number. Use WhatsApp or email below.</span>}
        <p className="field-hint">After the call, tap what happened:</p>
        <div className="leads-row">
          <button className="secondary compact" disabled={saving === lead.id} onClick={() => void logCall(lead, 'no_answer')}>No answer</button>
          <button className="secondary compact" disabled={saving === lead.id} onClick={() => setCallback(callback === lead.id ? '' : lead.id)}>Call back later</button>
          <button className="secondary compact" disabled={saving === lead.id} onClick={() => openVisit(lead, 'call')}>Booked a visit</button>
          <button className="secondary compact" disabled={saving === lead.id} onClick={() => void logCall(lead, 'starting_trial')}>Starting free week</button>
          <button className="secondary compact" disabled={saving === lead.id} onClick={() => void logCall(lead, 'not_interested')}>Not interested</button>
        </div>
        {callback === lead.id && <div className="leads-row"><span className="fam-fact">Call back:</span>{[[1, 'Tomorrow'], [3, 'In 3 days'], [7, 'Next week']].map(([d, text]) => <button key={d} className="primary compact" disabled={saving === lead.id} onClick={() => void logCall(lead, 'callback', Number(d))}>{text}</button>)}</div>}
      </div>}
      <div className="leads-row">
        {lead.phone && !showCall && <a className="secondary compact" href={`tel:${lead.phone.replace(/\s/g, '')}`}><Phone/> Call</a>}
        {lead.whatsapp && !lead.optedOut && <a className="primary compact" target="_blank" rel="noreferrer" href={`https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(hello(lead))}`}><MessageCircle/> WhatsApp</a>}
        {lead.whatsapp && !lead.optedOut && !sameDay(lastWhatsApp(lead), Date.now()) && <button className="secondary compact" disabled={saving === lead.id} onClick={() => markWhatsApped(lead)}>I've messaged them</button>}
        {lead.status !== 'joined' && lead.status !== 'lost' && !lead.optedOut && (lead.whatsapp
          ? <a className="secondary compact" target="_blank" rel="noreferrer" href={`https://wa.me/${lead.whatsapp}?text=${encodeURIComponent(joinMessage(lead, deposit))}`}><Link2/> Send join link</a>
          : lead.email ? <a className="secondary compact" href={`mailto:${lead.email}?subject=${encodeURIComponent('Joining Ryfields Gym')}&body=${encodeURIComponent(joinMessage(lead, deposit))}`}><Link2/> Send join link</a> : null)}
        {showStatus && (NEXT[lead.status] || []).map(step => <button key={step.to} className="secondary compact" disabled={saving === lead.id} onClick={() => (step.to === 'booked' ? openVisit(lead, 'status') : void update(lead, { status: step.to }))}>{step.label}</button>)}
        {lead.status === 'booked' && <button className="secondary compact" disabled={saving === lead.id} onClick={() => openVisit(lead, 'time')}>{lead.visitAt ? 'Change visit time' : 'Set visit time'}</button>}
        <button className="secondary compact" disabled={saving === lead.id} onClick={() => void update(lead, { optedOut: !lead.optedOut })}>{lead.optedOut ? 'Allow contact' : 'Do not contact'}</button>
        <button className="secondary compact" disabled={saving === lead.id} onClick={() => { void update(lead, { archived: !lead.archived }); setSelectedId('') }}>{lead.archived ? 'Back on the board' : 'Move to marketing list'}</button>
      </div>
      {visitFor?.id === lead.id && <div className="leads-row visit-picker">
        <span className="fam-fact">Visit day and time:</span>
        <input type="datetime-local" step={300} value={visitValue} onChange={e => setVisitValue(e.target.value)}/>
        <button className="primary compact" disabled={saving === lead.id || !visitValue} onClick={() => void saveVisit(lead)}>Save booking</button>
        <button className="secondary compact" onClick={() => setVisitFor(null)}>Cancel</button>
      </div>}
      <div className="leads-row lead-note-form">
        <input placeholder="Add a note (what they said, when to call back)" value={note[lead.id] || ''} onChange={e => setNote({ ...note, [lead.id]: e.target.value })}/>
        <button className="secondary compact" disabled={saving === lead.id || !(note[lead.id] || '').trim()} onClick={() => void update(lead, { note: note[lead.id] })}>Save note</button>
      </div>
      {panel && timeline(lead)}
    </>
  }

  return <>
    <header className="page-head">
      <div>
        <p className="eyebrow">Sales</p>
        <h1>Leads</h1>
        <p>People who asked about joining. Work down New first, ideally within the hour.</p>
      </div>
      <div className="leads-head-actions">
        {wide && <><button className={view === 'board' ? 'primary' : 'secondary'} onClick={() => setViewPref('board')}><LayoutGrid/> Board</button><button className={view === 'list' ? 'primary' : 'secondary'} onClick={() => setViewPref('list')}><List/> List</button></>}
        <button className="secondary" onClick={() => void load()} disabled={busy}><RefreshCw/> {busy ? 'Looking…' : 'Refresh'}</button>
        <button className="secondary" disabled={saving === 'import'} onClick={() => fileInput.current?.click()}><FileUp/> {saving === 'import' ? 'Importing…' : 'Import file'}</button>
        <input ref={fileInput} type="file" accept=".csv,.tsv,.txt" hidden onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file) }}/>
        <button className="primary" onClick={() => setAdding(!adding)}><Plus/> Add lead</button>
      </div>
    </header>
    {flash && <p className="lead-flash" role="status">{flash}</p>}
    {error && <p className="form-error">{error}</p>}
    {importNote && <p className="lead-note">{importNote}</p>}

    {view !== 'board' && autoPanel}

    {adding && <article className="panel leads-form">
      <h2>Add a lead</h2>
      <div className="leads-fields">
        <input placeholder="First name" value={form.firstName} onChange={e => setForm({ ...form, firstName: e.target.value })}/>
        <input placeholder="Last name" value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })}/>
        <input placeholder="Mobile" inputMode="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}/>
        <input placeholder="Email" inputMode="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}/>
        <input placeholder="What are they after?" value={form.goal} onChange={e => setForm({ ...form, goal: e.target.value })}/>
      </div>
      <div className="leads-row">
        <button className="primary" disabled={saving === 'add' || !form.firstName.trim()} onClick={() => void add()}>{saving === 'add' ? 'Saving…' : 'Save lead'}</button>
        <button className="secondary" onClick={() => setAdding(false)}>Cancel</button>
      </div>
    </article>}

    {view === 'board' ? <>
      {busy && !leads.length && <p className="muted">Loading leads…</p>}
      <p className="lead-note"><strong>{due.length - messagedToday} still to contact today</strong>{messagedToday > 0 ? `, ${messagedToday} already messaged` : ''}. Click a lead to open it. This page refreshes by itself.</p>
      <div className="leads-board">{boardColumns.map(column => <section className="board-col" key={column.id}>
        <h3>{column.label} <span>{boardLeads(column.id).length}</span></h3>
        {boardLeads(column.id).map(lead => { const stage = stageOf(lead, now); return <button type="button" key={lead.id} className={`board-card${selectedId === lead.id ? ' is-selected' : ''}`} onClick={() => setSelectedId(lead.id)}>
          <strong>{lead.firstName} {lead.lastName}</strong>
          <span>{lead.goal || 'No goal given'}</span>
          <small>{lead.phone}</small>
          <em>{lead.status === 'booked' ? (lead.visitAt ? `Booked for ${visitLabel(lead.visitAt)}` : 'Booked, no time set') : stage.name}{isDue(lead, now) ? ' · due' : ''}</em>
          {lastWhatsApp(lead) > 0 && <small>{whatsAppLabel(lastWhatsApp(lead))}</small>}
        </button> })}
        {!boardLeads(column.id).length && <p className="board-empty">Nobody here</p>}
      </section>)}</div>
      <label className="check-toggle"><input type="checkbox" checked={showLost} onChange={e => setShowLost(e.target.checked)}/> Show people who were not interested</label>
      <label className="check-toggle"><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)}/> Show the marketing list ({counts.archived || 0}): off the board, kept until they unsubscribe</label>
      {autoPanel}
      {selected && <><div className="lead-drawer-backdrop" onClick={() => setSelectedId('')}/><aside className="lead-drawer"><div className="leads-row"><button className="secondary compact" onClick={() => setSelectedId('')}>Close</button></div><article className="lead-card">{renderLead(selected, true)}</article></aside></>}
    </> : <>
    <div className="leads-tabs">
      {TABS.map(t => <button key={t.id} className={tab === t.id ? 'primary compact' : 'secondary compact'} onClick={() => setTab(t.id)}>{t.label} {counts[t.id] || 0}</button>)}
    </div>

    {tab === 'tocall' && due.length > 0 && <p className="lead-note"><strong>{due.length - messagedToday} still to message today</strong>{messagedToday > 0 ? `, ${messagedToday} already WhatsApped (at the bottom)` : ''}. Work from the top.</p>}

    {busy && !leads.length && <p className="muted">Loading leads…</p>}
    {!busy && !shown.length && <article className="panel"><p className="muted">{tab === 'tocall' ? 'All caught up. Nobody needs a call right now.' : leads.length ? 'Nobody in this list.' : 'No leads yet. They will appear here as soon as someone fills in the form, or you can add one by hand.'}</p></article>}

    <ul className="leads-list">{shown.map(lead => <li className="panel lead-card" key={lead.id}>{renderLead(lead)}</li>)}</ul>
    </>}
  </>
}
