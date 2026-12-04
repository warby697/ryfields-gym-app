import { ArrowLeft, Phone, Save } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { cancelMembership, restartMembership, suspendMembership, acknowledgeCancellation, addMemberNote, grantClassCredits, linkMemberAccount, recordCashPayment, setCashSchedule, setMemberChecked, subscribeToMemberFeedback, subscribeToMemberNotes, subscribeToStatusHistory, toDate, updateMember, type FeedbackEntry, type MemberNote, type StatusHistory, blockFromRejoining, liftBlock } from './memberService'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { db, firebaseConfigured, functions } from '../../lib/firebase'
import { httpsCallable } from '../../lib/netlifyFunctions'
import { setResponsibleAdult } from './memberService'
import { goalLabel, statusLabel, type Member } from './types'

const PARQ_LABELS: [string, string][] = [
  ['q1', 'Heart condition — doctor advised limited activity'],
  ['q2', 'Chest pain during physical activity'],
  ['q3', 'Chest pain at rest in the past month'],
  ['q4', 'Dizziness or loss of consciousness'],
  ['q5', 'Bone or joint problem worsened by activity'],
  ['q6', 'Prescribed drugs for blood pressure / heart'],
  ['q7', 'Other reason not to do physical activity'],
]

function CashPanel({ member, onUpdate }: { member: Member; onUpdate(m: Member): void }) {
  const s = member.cashSchedule
  const [amount, setAmount] = useState((((s?.amountMinor ?? 0) / 100) || '').toString())
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10))
  const [dueAt, setDueAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fmt = (v?: { toDate(): Date } | Date) => { const d = toDate(v); return d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d) : '—' }
  const minor = () => Math.round(parseFloat(amount || '0') * 100)
  async function record() {
    if (!minor()) { setMsg('Enter an amount.'); return }
    setBusy(true); setMsg('')
    try {
      const r = await recordCashPayment(member.id, minor(), paidAt)
      const next = r?.nextDueAt ? new Date(r.nextDueAt) : s?.nextDueAt
      onUpdate({ ...member, paymentProvider: 'cash', cashSchedule: { amountMinor: minor(), intervalMonths: s?.intervalMonths ?? 1, nextDueAt: next, lastPaidAt: new Date(paidAt), lastAmountMinor: minor(), active: true } })
      setMsg('Payment recorded.')
    } catch { setMsg('Could not record the payment.') } finally { setBusy(false) }
  }
  async function setup() {
    if (!minor() || !dueAt) { setMsg('Enter an amount and a due date.'); return }
    setBusy(true); setMsg('')
    try {
      await setCashSchedule(member.id, minor(), dueAt, s?.intervalMonths ?? 1)
      onUpdate({ ...member, paymentProvider: 'cash', cashSchedule: { amountMinor: minor(), intervalMonths: s?.intervalMonths ?? 1, nextDueAt: new Date(dueAt), lastPaidAt: s?.lastPaidAt, lastAmountMinor: s?.lastAmountMinor, active: true } })
      setMsg('Cash schedule saved.')
    } catch { setMsg('Could not save the schedule.') } finally { setBusy(false) }
  }
  const hasSchedule = s?.amountMinor != null && s?.nextDueAt
  return <article className="panel cash-panel">
    <p className="eyebrow">Cash membership</p>
    {hasSchedule ? <>
      <div className="cash-status">
        <div><small>Next payment</small><strong>£{((s!.amountMinor) / 100).toFixed(2)}</strong><span>due {fmt(s!.nextDueAt)}</span></div>
        <div><small>Last paid</small><strong>{s!.lastPaidAt ? `£${((s!.lastAmountMinor ?? s!.amountMinor) / 100).toFixed(2)}` : '—'}</strong><span>{s!.lastPaidAt ? fmt(s!.lastPaidAt) : 'no payments yet'}</span></div>
      </div>
      {msg && <p className="review-note">{msg}</p>}
      <div className="cash-record">
        <label>Amount £<input type="number" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>Paid on<input type="date" value={paidAt} onChange={e => setPaidAt(e.target.value)} /></label>
        <button className="primary" disabled={busy} onClick={record}>{busy ? 'Saving…' : 'Record payment'}</button>
      </div>
    </> : <>
      <p>Set up a monthly cash schedule so this member and staff can track what’s due.</p>
      {msg && <p className="review-note">{msg}</p>}
      <div className="cash-record">
        <label>Amount £<input type="number" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>First payment due<input type="date" value={dueAt} onChange={e => setDueAt(e.target.value)} /></label>
        <button className="primary" disabled={busy || !dueAt} onClick={setup}>{busy ? 'Saving…' : 'Set up schedule'}</button>
      </div>
    </>}
  </article>
}
import { subscribeToMembershipTypes } from '../memberships/membershipService'
import type { MembershipType } from '../memberships/types'

// Reads a British-style date. Accepts 31/08/2011, 31-8-2011 and 31082011, so
// staff can type it the way they say it rather than the way a computer stores it.
function parseTypedDate(text:string){
  const trimmed=text.trim()
  const parts=trimmed.match(/^(\d{1,2})\s*[/\-. ]\s*(\d{1,2})\s*[/\-. ]\s*(\d{4})$/)||trimmed.match(/^(\d{2})(\d{2})(\d{4})$/)
  if(!parts)return ''
  const day=Number(parts[1]),month=Number(parts[2]),year=Number(parts[3])
  if(month<1||month>12||day<1||day>31||year<1900)return ''
  const iso=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`
  // Rejects the likes of 31/02: the date only survives if it round-trips.
  const check=new Date(`${iso}T00:00:00Z`)
  if(Number.isNaN(check.getTime())||check.getUTCDate()!==day||check.getUTCMonth()+1!==month)return ''
  if(check.getTime()>Date.now())return ''
  return iso
}
const toTyped=(iso:string)=>{const p=iso.split('-');return p.length===3?`${p[2]}/${p[1]}/${p[0]}`:''}

// Type it or pick it, whichever is quicker. Both boxes drive the same value.
function DateOfBirthField({value,onTeenPlan,onChange,onUsable}:{value:string;onTeenPlan:boolean;onChange(iso:string):void;onUsable(ok:boolean):void}){
  const [typed,setTyped]=useState(value?toTyped(value):'')
  // Keep the box in step when the member changes underneath us.
  useEffect(()=>{setTyped(value?toTyped(value):'')},[value])
  const partial=typed.trim().length>0&&!parseTypedDate(typed)
  // Half-typed dates must not be saved silently as whatever was there before.
  useEffect(()=>{onUsable(!partial)},[partial,onUsable])
  return <label>Date of birth
    <div className="dob-field">
      <input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" value={typed}
        onChange={e=>{const next=e.target.value;setTyped(next);const iso=parseTypedDate(next);if(iso)onChange(iso);else if(!next.trim())onChange('')}}/>
      <input type="date" aria-label="Pick a date of birth" max={new Date().toISOString().slice(0,10)} value={value}
        onChange={e=>{onChange(e.target.value);setTyped(e.target.value?toTyped(e.target.value):'')}}/>
    </div>
    {partial?<small className="field-hint">Type it as dd/mm/yyyy, for example 31/08/2011</small>
      :value?<small className="field-hint">{ageFrom(value,onTeenPlan)}</small>:null}
  </label>
}

// Shown under the date box so a wrong year is caught before it is saved.
function ageFrom(dob:string,onTeenPlan:boolean){
  const born=new Date(dob)
  if(Number.isNaN(born.getTime()))return ''
  const now=new Date()
  let years=now.getFullYear()-born.getFullYear()
  const monthDay=now.getMonth()-born.getMonth()||now.getDate()-born.getDate()
  if(monthDay<0)years--
  if(years<0||years>120)return 'That date looks wrong'
  // The teen rate is the only plan an age can contradict, so only mention it there.
  const mismatch=onTeenPlan&&(years<13||years>17)?` — too ${years<13?'young':'old'} for the teen rate`:''
  return `${years} years old${mismatch}`
}

function MembershipControls({member,onChange}:{member:Member;onChange(m:Member):void}){
  const[mode,setMode]=useState<'none'|'suspend'|'cancel'|'block'>('none')
  const[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const status=member.membershipStatus
  const suspended=status==='suspended',cancelled=status==='cancelled'
  const blocked=member.blockedFromRejoining===true
  const canAct=['active','payment_failed'].includes(status)
  async function run(kind:'suspend'|'cancel'|'restart'|'block'|'unblock'){
    setBusy(true);setMessage('')
    try{
      if(kind==='block'){
        await blockFromRejoining(member.id,reason.trim()||'Blocked by staff')
        onChange({...member,blockedFromRejoining:true})
        setMode('none');setReason('')
        setMessage('Blocked. They cannot start another membership or scan in, and you will get an email if they try.')
        return
      }
      if(kind==='unblock'){
        await liftBlock(member.id)
        onChange({...member,blockedFromRejoining:false})
        setMode('none');setReason('')
        setMessage('Block lifted. They can join again.')
        return
      }
      const call=kind==='suspend'?suspendMembership:kind==='cancel'?cancelMembership:restartMembership
      const result=await call(member.id,reason.trim()||(kind==='suspend'?'Suspended by staff':kind==='cancel'?'Cancelled by staff':'Restarted by staff'))
      onChange({...member,membershipStatus:kind==='cancel'?'cancelled':kind==='suspend'?'suspended':'active'})
      setMode('none');setReason('')
      setMessage(result.paymentsHandled?result.note+'.':result.note+'. Worth checking that yourself.')
    }catch(err){setMessage(err instanceof Error&&err.message?err.message:'That could not be done just now.')}
    finally{setBusy(false)}
  }
  // A cancelled member still needs blocking sometimes, which is the whole point.
  if(cancelled&&!blocked&&mode!=='block')return <div className="membership-controls">
    {message&&<p className="review-note">{message}</p>}
    <div className="head-actions"><button className="secondary subtle" disabled={busy} onClick={()=>setMode('block')}>Block from rejoining</button></div>
  </div>
  if(cancelled&&blocked)return <div className="membership-controls">
    <p className="review-note">Blocked from rejoining. They cannot start another membership or scan in, and you get an email if they try.</p>
    {message&&<p className="review-note">{message}</p>}
    <div className="head-actions"><button className="secondary subtle" disabled={busy} onClick={()=>void run('unblock')}>{busy?'Working…':'Lift the block'}</button></div>
  </div>
  return <div className="membership-controls">
    {suspended&&<p className="review-note">Suspended. Payments are paused and nothing is being collected. It all starts again by itself the next time they scan in at the door.</p>}
    {message&&<p className="review-note">{message}</p>}
    {mode==='none'?<div className="head-actions">
      {suspended&&<button className="secondary" disabled={busy} onClick={()=>run('restart')}>{busy?'Restarting…':'Restart now'}</button>}
      {canAct&&<button className="secondary" disabled={busy} onClick={()=>setMode('suspend')}>Suspend</button>}
      <button className="secondary subtle" disabled={busy} onClick={()=>setMode('cancel')}>Cancel membership</button>
      {blocked
        ? <button className="secondary subtle" disabled={busy} onClick={()=>void run('unblock')}>Lift the block</button>
        : <button className="secondary subtle" disabled={busy} onClick={()=>setMode('block')}>Block from rejoining</button>}
    </div>:<div className="control-confirm">
      <p>{mode==='suspend'
        ?'Their payments stop until they come back. No email is sent, and they restart automatically when they next scan in.'
        :mode==='block'
        ?'They will not be able to start another membership or scan in at the door, and signing up again with a different email address will not get round it. They are told to speak to you or Becky, and you get an email the moment they try. Nothing is sent to them now.'
        :'Their payments stop for good and they get an email confirming it, telling them they are welcome back any time.'}</p>
      <label>Reason (kept on their record)<input value={reason} onChange={e=>setReason(e.target.value)} placeholder={mode==='suspend'?'Going travelling for a few months':mode==='block'?'Fifth membership, trained every time, never paid':'Moving away'}/></label>
      <div className="head-actions">
        <button className="primary" disabled={busy} onClick={()=>void run(mode)}>{busy?'Working…':mode==='suspend'?'Suspend membership':mode==='block'?'Block them':'Cancel and send the email'}</button>
        <button className="secondary subtle" disabled={busy} onClick={()=>{setMode('none');setReason('')}}>Back</button>
      </div>
    </div>}
  </div>
}

export function MemberProfile({member,onBack,onChange}:{member:Member;onBack():void;onChange(member:Member):void}){
  const [form,setForm]=useState(member),[note,setNote]=useState(''),[notes,setNotes]=useState<MemberNote[]>([]),[history,setHistory]=useState<StatusHistory[]>([]),[saving,setSaving]=useState(false),[dobUsable,setDobUsable]=useState(true),[message,setMessage]=useState(''),[plans,setPlans]=useState<MembershipType[]>([])
  const [linkEmail,setLinkEmail]=useState('')
  const [dependants,setDependants]=useState<{id:string;name:string;memberNumber:string;status:string}[]>([])
  const [guardian,setGuardian]=useState<{id:string;name:string}|null>(null)
  const [adultSearch,setAdultSearch]=useState(''),[adultResults,setAdultResults]=useState<{id:string;name:string;plan:string}[]>([])
  // Who is on this member's account, and who is responsible for them.
  useEffect(()=>{if(!firebaseConfigured)return
    return onSnapshot(query(collection(db,'members'),where('linkedAdultMemberId','==',member.id)),
      snapshot=>setDependants(snapshot.docs.map(d=>({id:d.id,name:`${d.get('firstName')||''} ${d.get('lastName')||''}`.trim(),memberNumber:String(d.get('memberNumber')||''),status:String(d.get('membershipStatus')||'')}))),
      ()=>setDependants([]))},[member.id])
  useEffect(()=>{const id=form.linkedAdultMemberId
    if(!firebaseConfigured||!id){setGuardian(null);return}
    return onSnapshot(collection(db,'members'),snapshot=>{const found=snapshot.docs.find(d=>d.id===id)
      setGuardian(found?{id:found.id,name:`${found.get('firstName')||''} ${found.get('lastName')||''}`.trim()}:null)},()=>setGuardian(null))},[form.linkedAdultMemberId])
  useEffect(()=>{const text=adultSearch.trim()
    if(text.length<4||!firebaseConfigured){setAdultResults([]);return}
    let live=true
    const timer=window.setTimeout(async()=>{
      try{const found=(await httpsCallable<{text:string},{members:{id:string;name:string;plan:string}[]}>(functions,'searchCheckInMembers')({text})).data.members
        if(live)setAdultResults(found.filter(person=>person.id!==member.id))}catch{if(live)setAdultResults([])}},250)
    return()=>{live=false;window.clearTimeout(timer)}},[adultSearch,member.id])
  async function linkAdult(id:string|null,name?:string){setSaving(true);setMessage('')
    try{await setResponsibleAdult(member.id,id)
      const updated={...form,linkedAdultMemberId:id};setForm(updated);onChange(updated)
      setAdultSearch('');setAdultResults([])
      setMessage(id?`Linked to ${name}.`:'Responsible adult removed.')}
    catch(err){setMessage(err instanceof Error&&err.message?err.message:'That link could not be saved.')}
    finally{setSaving(false)}}
  useEffect(()=>{setForm(member)},[member])
  useEffect(()=>subscribeToMembershipTypes(setPlans,()=>undefined),[])
  const [feedback,setFeedback]=useState<FeedbackEntry[]>([])
  useEffect(()=>{const failed=()=>setMessage('Some member activity could not be loaded.');const stops=[subscribeToMemberNotes(member.id,setNotes,failed),subscribeToStatusHistory(member.id,setHistory,failed),subscribeToMemberFeedback(member.id,setFeedback,()=>{})];return()=>stops.forEach(stop=>stop())},[member.id])
  const FACES=['😞','🙁','😐','🙂','😄']
  const hapAvg=feedback.length?feedback.reduce((s,f)=>s+(f.rating||0),0)/feedback.length:0
  const date=(value?:{toDate():Date}|Date)=>value?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric'}).format(value instanceof Date?value:value.toDate()):'Not recorded'
  async function save(event:FormEvent){event.preventDefault();if(!dobUsable){setMessage('That date of birth cannot be read. Type it as dd/mm/yyyy.');return}setSaving(true);setMessage('');try{await updateMember(member.id,{firstName:form.firstName,lastName:form.lastName,email:form.email,phone:form.phone,...(form.dob?{dob:form.dob}:{})});onChange(form);setMessage('Member details saved.')}catch{setMessage('Changes could not be saved.')}finally{setSaving(false)}}
  async function submitNote(event:FormEvent){event.preventDefault();if(!note.trim())return;setSaving(true);try{const saved=await addMemberNote(member.id,note.trim());if(!notes.some(item=>item.id===saved.id))setNotes(current=>[{id:saved.id,body:note.trim()},...current]);setNote('')}catch{setMessage('Note could not be added.')}finally{setSaving(false)}}
  const plan=plans.find(item=>item.id===form.membershipTypeId)
  const payMinor=typeof form.priceMinor==='number'?form.priceMinor:plan?.priceMinor
  const ended=['cancelled','none','suspended'].includes(form.membershipStatus)
  const paying=ended?'Nothing, not a paying member':payMinor==null?'Nothing on file':`£${(payMinor/100).toFixed(2).replace(/\.00$/,'')} ${(form.cashSchedule?.intervalMonths??1)>1?`every ${form.cashSchedule?.intervalMonths} months`:`per ${plan?.billingInterval==='annual'?'year':'month'}`}`
  async function toggleChecked(){const next=!form.staffChecked;try{await setMemberChecked(member.id,next);const u={...form,staffChecked:next,needsReview:!next,reviewReason:next?null:'Manually marked for review'};setForm(u);onChange(u);setMessage(next?'Review completed.':'Added back to the review list.')}catch{setMessage('Could not update the review status.')}}
  async function submitLink(event:FormEvent){event.preventDefault();if(!linkEmail.trim())return;setSaving(true);setMessage('');try{await linkMemberAccount(member.id,linkEmail.trim());const u={...form,authUid:'linked'};setForm(u);onChange(u);setLinkEmail('');setMessage('Account linked — they now have member access.')}catch{setMessage('Could not link that account. Check the email is registered.')}finally{setSaving(false)}}
  async function ackCancel(){setSaving(true);setMessage('');try{await acknowledgeCancellation(member.id);const u={...form,cancellationAcknowledged:true,needsReview:false};setForm(u);onChange(u);setMessage('Cancellation acknowledged.')}catch{setMessage('Could not acknowledge this just now.')}finally{setSaving(false)}}
  async function addCredits(delta:number){setSaving(true);setMessage('');try{const next=await grantClassCredits(member.id,delta);const u={...form,classCredits:next};setForm(u);onChange(u);setMessage(delta>0?`Added ${delta} class ${delta===1?'pass':'passes'} — they’ll see it straight away.`:'Class passes updated.')}catch{setMessage('Could not update class passes just now.')}finally{setSaving(false)}}
  return <><button className="back-button" onClick={onBack}><ArrowLeft/> Back to members</button><header className="profile-head"><div className="profile-avatar">{form.firstName[0]}{form.lastName[0]}</div><div><p className="eyebrow">{form.membershipTypeName||'Member'}</p><h1>{form.firstName} {form.lastName}</h1><span className={`profile-status status-${form.membershipStatus}`}>{statusLabel[form.membershipStatus]}</span></div>{form.phone&&<a className="secondary profile-call" href={`tel:${form.phone.replace(/\s+/g,'')}`}><Phone size={16}/> Call {form.firstName}</a>}</header>{message&&<div className="notice">{message}</div>}<section className="profile-grid"><article className="panel"><p className="eyebrow">Member details</p><h2>Contact information</h2><form className="profile-form" onSubmit={save}><div className="form-grid"><label>First name<input required value={form.firstName} onChange={e=>setForm({...form,firstName:e.target.value})}/></label><label>Last name<input required value={form.lastName} onChange={e=>setForm({...form,lastName:e.target.value})}/></label></div><label>Email address<input required type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label><label>Phone number<input type="tel" value={form.phone||''} onChange={e=>setForm({...form,phone:e.target.value})}/></label><DateOfBirthField value={form.dob||''} onTeenPlan={form.membershipTypeId==='teen'} onChange={dob=>setForm({...form,dob})} onUsable={setDobUsable}/><button className="primary" disabled={saving||!dobUsable}><Save/> {saving?'Saving…':'Save details'}</button></form></article><aside className="profile-side"><article className="panel"><p className="eyebrow">Membership</p><h2>{form.membershipTypeName||form.membershipTypeId}</h2><dl><div><dt>Paying</dt><dd>{paying}</dd></div><div><dt>Status</dt><dd>{statusLabel[form.membershipStatus]}</dd></div><div><dt>Member since</dt><dd>{date(form.createdAt)}</dd></div></dl><MembershipControls member={form} onChange={m=>{setForm(m);onChange(m)}}/></article><article className="panel family-panel"><p className="eyebrow">Family</p><h2>Who is on this account</h2>
      {dependants.length>0&&<><p className="family-label">Young people on this account</p><ul className="family-list">{dependants.map(person=><li key={person.id}><span><strong>{person.name}</strong><small>{person.memberNumber} · {person.status.replace('_',' ')}</small></span></li>)}</ul></>}
      {form.linkedAdultMemberId
        ? <p className="family-guardian">Responsible adult: <strong>{guardian?guardian.name:'…'}</strong> <button className="link-button" disabled={saving} onClick={()=>linkAdult(null)}>Remove</button></p>
        : <><p className="family-label">No responsible adult set. Search for the member who pays for them.</p>
           <label className="search-adult">Responsible adult<input value={adultSearch} onChange={event=>setAdultSearch(event.target.value)} placeholder="Type at least four letters of their name"/></label>
           {adultResults.length>0&&<ul className="family-list">{adultResults.map(person=><li key={person.id}><span><strong>{person.name}</strong><small>{person.plan}</small></span><button className="secondary compact" disabled={saving} onClick={()=>linkAdult(person.id,person.name)}>Link</button></li>)}</ul>}</>}
      {dependants.length===0&&!form.linkedAdultMemberId&&<p className="family-hint">Nobody is linked to this member yet.</p>}
    </article><article className="panel credits-panel"><p className="eyebrow">Class passes</p><h2>{form.classCredits??0} {(form.classCredits??0)===1?'pass':'passes'}</h2><p>Give free class passes on the house — they update instantly.</p><div className="credit-buttons"><button className="secondary" disabled={saving} onClick={()=>addCredits(1)}>+1</button><button className="secondary" disabled={saving} onClick={()=>addCredits(3)}>+3</button><button className="secondary" disabled={saving} onClick={()=>addCredits(5)}>+5</button>{(form.classCredits??0)>0&&<button className="secondary subtle" disabled={saving} onClick={()=>addCredits(-1)}>−1</button>}</div></article><FreeWeekPanel member={form}/><StartOnDatePanel member={form} plans={plans}/><article className="panel hap-panel"><p className="eyebrow">Happiness-ometer</p><h2>{hapAvg?<>{hapAvg.toFixed(1)}<small> / 5</small> {FACES[Math.round(hapAvg)-1]||''}</>:'No scores yet'}</h2>{feedback.length?<div className="hap-list">{feedback.slice(0,6).map(f=><div className="hap-row" key={f.id}><span className="hap-face">{FACES[f.rating-1]||'😐'}</span><div>{f.prompt&&<small className="hap-prompt">{f.prompt}</small>}{f.comment?<p>{f.comment}</p>:<p className="muted-note">No comment</p>}<small className="hap-date">{f.updatedAt?date(f.updatedAt):''}</small></div></div>)}</div>:<p className="review-note">Nothing logged yet — members are asked in the app.</p>}</article>{form.membershipStatus==='cancelled'&&<article className={`panel cancel-ack${form.cancellationAcknowledged?' seen':''}`}><p className="eyebrow">Cancelled membership</p>{form.cancellationAcknowledged?<p>✓ Seen — now a normal account with no active membership.</p>:<><p>Their payment was cancelled. Once you’ve seen this, confirm it and it stops being flagged — becoming a normal no-membership account.</p><button className="primary" disabled={saving} onClick={ackCancel}>Confirm we’ve seen this</button></>}</article>}{(form.dob||form.addressLine||form.nextOfKin?.name||form.medicalFlag||form.guardianEmail||form.parq||form.goal)&&<article className="panel"><p className="eyebrow">Personal & health</p>{form.medicalFlag&&<p className="medical-alert">⚕️ Medical flag{form.medicalDetails?` — ${form.medicalDetails}`:''}</p>}<div className="ph-list">{form.goal&&<div className="ph-row"><span className="ph-label">Here for</span><span className="ph-value">{goalLabel[form.goal]||form.goal}</span></div>}<div className="ph-row"><span className="ph-label">Date of birth</span><span className="ph-value">{form.dob?date(new Date(form.dob)):'Not recorded'}</span></div><div className="ph-row"><span className="ph-label">Address</span><span className="ph-value">{[form.addressLine,form.postcode].filter(Boolean).join(', ')||'Not recorded'}</span></div><div className="ph-row"><span className="ph-label">Next of kin</span><span className="ph-value">{form.nextOfKin?.name?<>{form.nextOfKin.name}{form.nextOfKin.relationship?<em> · {form.nextOfKin.relationship}</em>:null}{form.nextOfKin.phone?<a href={`tel:${form.nextOfKin.phone.replace(/\s+/g,'')}`}>{form.nextOfKin.phone}</a>:null}</>:'Not recorded'}</span></div>{form.guardianEmail&&<div className="ph-row"><span className="ph-label">Guardian</span><span className="ph-value">{form.guardianEmail}</span></div>}</div>{form.parq&&(()=>{const flagged=PARQ_LABELS.filter(([k])=>form.parq![k]);return <div className="parq-block"><p className="parq-title">PAR-Q health screening</p>{flagged.length?<ul className="parq-flags">{flagged.map(([k,label])=><li key={k}>{label}</li>)}</ul>:<p className="parq-clear">No concerns flagged.</p>}</div>})()}</article>}<article className="panel"><p className="eyebrow">Staff review</p><label className="check-toggle"><input type="checkbox" checked={!form.needsReview&&!!form.staffChecked} onChange={toggleChecked}/> Review complete</label>{form.needsReview&&<p className="review-note">⚑ {form.reviewReason||'This member needs checking.'}</p>}<dl><div><dt>Login</dt><dd>{form.authUid?'Linked ✓':'Not linked'}</dd></div></dl>{!form.authUid&&<form className="profile-form link-form" onSubmit={submitLink}><label>Link a login by email<input type="email" value={linkEmail} onChange={e=>setLinkEmail(e.target.value)} placeholder="account email…"/></label><button className="secondary" disabled={saving||!linkEmail.trim()}>Link account</button></form>}</article>{(form.paymentProvider==='cash'||form.cashSchedule)&&<CashPanel member={form} onUpdate={u=>{setForm(u);onChange(u)}}/>}<article className="panel"><p className="eyebrow">Private staff notes</p><form className="note-form" onSubmit={submitNote}><textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="Add a note about this member…"/><button className="secondary" disabled={saving||!note.trim()}>Add note</button></form>{notes.map(item=><div className="note" key={item.id}><p>{item.body}</p><small>{item.createdAt?date(item.createdAt):'Just now'} · Staff</small></div>)}</article><article className="panel"><p className="eyebrow">Status history</p><div className="history-item"><i/><div><strong>{statusLabel[form.membershipStatus]}</strong><small>Current membership status</small></div></div>{history.map(item=><div className="history-item muted" key={item.id}><i/><div><strong>{statusLabel[item.to as keyof typeof statusLabel]||item.to}</strong><small>{item.reason||'Status changed'} · {date(item.effectiveAt)}</small></div></div>)}<div className="history-item muted"><i/><div><strong>Member created</strong><small>{date(form.createdAt)}</small></div></div></article></aside></section></>
}

// Signing someone up in person with their first payment on a date they choose, up to six weeks ahead.
// They set up the Direct Debit on their own phone, can train from then, and nothing is taken until the date.
function StartOnDatePanel({ member, plans }: { member: Member; plans: MembershipType[] }) {
  const m = member as unknown as { id: string; membershipStatus?: string; scheduledDirectDebitStart?: string | null; membershipTypeName?: string }
  const [planId, setPlanId] = useState(''), [startDate, setStartDate] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('')
  const iso = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
  const nice = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const choices = plans.filter(plan => plan.active && plan.id !== 'teen')
  async function schedule() {
    setBusy(true); setError('')
    try { await httpsCallable(functions, 'scheduleMembershipStart')({ memberId: m.id, membershipTypeId: planId, startDate }); setDone(`Done. Ask ${member.firstName} to open the app on their phone and tap Set up Direct Debit. Nothing is taken until ${nice(startDate)}.`) }
    catch (err) { setError(err instanceof Error ? err.message : 'That could not be saved.') }
    finally { setBusy(false) }
  }
  if (done) return <article className="panel"><p className="eyebrow">Start on a date</p><h2>Set up</h2><p>{done}</p></article>
  if (m.membershipStatus === 'pending_payment' && m.scheduledDirectDebitStart) return <article className="panel"><p className="eyebrow">Start on a date</p><h2>Waiting for their Direct Debit</h2><p>{m.membershipTypeName || 'Membership'}, first payment {nice(m.scheduledDirectDebitStart)}. They set the Direct Debit up from their own app.</p></article>
  if (!['', 'none', 'cancelled', undefined].includes(m.membershipStatus)) return null
  return <article className="panel"><p className="eyebrow">Start on a date</p><h2>Sign up in person</h2><p>Pick the plan and the day the first payment is taken. They set up a Direct Debit on their phone, no card, and can train straight away.</p>
    <label>Plan<select value={planId} onChange={event => setPlanId(event.target.value)}><option value="">Choose a plan</option>{choices.map(plan => <option key={plan.id} value={plan.id}>{plan.name} (£{(plan.priceMinor / 100).toFixed(2).replace(/\.00$/, '')})</option>)}</select></label>
    <label>First payment on<input type="date" min={iso(7)} max={iso(45)} value={startDate} onChange={event => setStartDate(event.target.value)}/></label>
    <p className="field-hint">Between a week and six weeks from today.</p>
    {error && <p className="form-error">{error}</p>}
    <button className="secondary" disabled={busy || !planId || !startDate} onClick={() => void schedule()}>{busy ? 'Saving…' : 'Set up membership'}</button></article>
}

// Staff can choose to offer a free week (a referral, say). Ad leads get it on their own.
function FreeWeekPanel({ member }: { member: Member }) {
  const m = member as unknown as { id: string; membershipStatus?: string; trialEligible?: boolean; trialStartedAt?: { toDate(): Date }; trialEndsAt?: { toDate(): Date } }
  const [offered, setOffered] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const ends = m.trialEndsAt?.toDate?.(), day = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  async function offer() {
    setBusy(true); setError('')
    try { await httpsCallable(functions, 'offerFreeWeek')({ memberId: m.id }); setOffered(true) }
    catch (err) { setError(err instanceof Error ? err.message : 'That could not be saved.') }
    finally { setBusy(false) }
  }
  const noPlan = ['', 'none', undefined].includes(m.membershipStatus)
  if (m.trialStartedAt) return <article className="panel"><p className="eyebrow">Free week</p><h2>{ends && ends.getTime() > Date.now() ? `On their free week until ${day(ends)}` : 'Had their free week'}</h2></article>
  if (!noPlan) return null
  if (m.trialEligible || offered) return <article className="panel"><p className="eyebrow">Free week</p><h2>Offered, not started yet</h2><p>It shows on their home screen. They start it themselves.</p></article>
  return <article className="panel"><p className="eyebrow">Free week</p><h2>Not offered</h2><p>Give them a free week to try the gym. It shows on their home screen.</p>{error && <p className="form-error">{error}</p>}<button className="secondary" disabled={busy} onClick={() => void offer()}>{busy ? 'Saving…' : 'Offer a free week'}</button></article>
}
