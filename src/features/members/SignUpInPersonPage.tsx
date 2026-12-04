import { useEffect, useState, type FormEvent } from 'react'
import { NavLink } from 'react-router-dom'
import { TypedDateInput } from '../../components/TypedDateInput'
import { functions } from '../../lib/firebase'
import { httpsCallable } from '../../lib/netlifyFunctions'
import { subscribeToMembershipTypes } from '../memberships/membershipService'
import type { MembershipType } from '../memberships/types'
import { JoinCheckout, canPayInsideTheApp } from '../portal/JoinCheckout'

// Signing someone up while they are standing in front of you, in one go:
// their details, then the first month on the card, then the Direct Debit.

const PARQ: [string, string][] = [
  ['q1', 'Has a doctor ever said you have a heart condition and that you should only do physical activity recommended by a doctor?'],
  ['q2', 'Do you feel pain in your chest when you do physical activity?'],
  ['q3', 'In the past month, have you had chest pain when you were not doing physical activity?'],
  ['q4', 'Do you lose your balance because of dizziness, or do you ever lose consciousness?'],
  ['q5', 'Do you have a bone or joint problem that could be made worse by a change in your physical activity?'],
  ['q6', 'Is a doctor currently prescribing drugs for your blood pressure or a heart condition?'],
  ['q7', 'Do you know of any other reason why you should not do physical activity?'],
]
const noQuestions = { q1: false, q2: false, q3: false, q4: false, q5: false, q6: false, q7: false } as Record<string, boolean>
const blank = { firstName: '', lastName: '', email: '', phone: '', dob: '', addressLine: '', postcode: '', membershipTypeId: '', nokName: '', nokRelationship: '', nokPhone: '', medicalDetails: '', adultEmail: '' }
type Done = { memberId: string; memberNumber: string; firstName: string; lastName: string; email: string }
const message = (err: unknown, fallback: string) => err instanceof Error && err.message ? err.message : fallback

export function SignUpInPersonPage() {
  const [plans, setPlans] = useState<MembershipType[]>([])
  const [form, setForm] = useState(blank)
  const [parq, setParq] = useState(noQuestions)
  const [terms, setTerms] = useState(false)
  const [marketing, setMarketing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [member, setMember] = useState<Done | null>(null)
  const [cardSecret, setCardSecret] = useState<string | null>(null)
  const [cardPaid, setCardPaid] = useState(false)
  const [payBusy, setPayBusy] = useState(false)
  const [payError, setPayError] = useState('')

  useEffect(() => subscribeToMembershipTypes(items => setPlans(items.filter(plan => plan.active && plan.billingInterval !== 'annual')), () => undefined), [])
  const plan = plans.find(item => item.id === form.membershipTypeId)
  // Teen and Family both sit under a paying adult member.
  const isTeen = form.membershipTypeId === 'teen' || form.membershipTypeId === 'family' || form.membershipTypeId === 'family_plus'
  const anyParq = Object.values(parq).some(Boolean)
  const set = (key: keyof typeof blank) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value })

  async function create(event: FormEvent) {
    event.preventDefault()
    if (!form.dob) { setError('Type their date of birth as dd/mm/yyyy.'); return }
    if (!form.membershipTypeId) { setError('Choose a membership.'); return }
    setBusy(true); setError('')
    try {
      const { data } = await httpsCallable<unknown, Done>(functions, 'signUpInPerson')({
        firstName: form.firstName, lastName: form.lastName, email: form.email, phone: form.phone, dob: form.dob,
        addressLine: form.addressLine, postcode: form.postcode, membershipTypeId: form.membershipTypeId,
        nextOfKin: { name: form.nokName, relationship: form.nokRelationship, phone: form.nokPhone },
        parq, medicalDetails: form.medicalDetails, adultEmail: form.adultEmail, termsAccepted: true, marketingConsent: marketing,
      })
      setMember(data)
      window.scrollTo({ top: 0 })
    } catch (err) { setError(message(err, 'They could not be signed up just now. Please try again.')) }
    finally { setBusy(false) }
  }

  async function payByCard() {
    if (!member) return
    setPayBusy(true); setPayError('')
    try {
      const { data } = await httpsCallable<unknown, { url?: string | null; clientSecret?: string | null }>(functions, 'startMembershipCardCheckout')({ memberId: member.memberId, embedded: canPayInsideTheApp })
      if (data.clientSecret) { setCardSecret(data.clientSecret); setPayBusy(false); return }
      if (!data.url) throw new Error('The card payment could not be opened.')
      window.location.href = data.url
    } catch (err) { setPayError(message(err, 'The card payment could not be opened.')); setPayBusy(false) }
  }

  async function directDebit() {
    if (!member) return
    setPayBusy(true); setPayError('')
    try {
      const { data } = await httpsCallable<unknown, { authorisationUrl?: string }>(functions, 'startDirectDebit')({ memberId: member.memberId })
      if (!data.authorisationUrl) throw new Error('The Direct Debit page could not be opened.')
      window.location.href = data.authorisationUrl
    } catch (err) { setPayError(message(err, 'The Direct Debit page could not be opened.')); setPayBusy(false) }
  }

  function another() { setMember(null); setForm(blank); setParq(noQuestions); setTerms(false); setMarketing(false); setCardPaid(false); setCardSecret(null); setPayError(''); window.scrollTo({ top: 0 }) }

  if (member) {
    const price = plan ? `£${(plan.priceMinor / 100).toFixed(2).replace(/\.00$/, '')} a month` : ''
    return <>
      <header className="page-head"><div><p className="eyebrow">Sign up in person</p><h1>{member.firstName} {member.lastName}</h1><p>{member.memberNumber}{plan ? ` · ${plan.name} · ${price}` : ''}</p></div></header>
      {cardSecret && !cardPaid && <JoinCheckout clientSecret={cardSecret} onPaid={() => { setCardPaid(true); setCardSecret(null); setPayBusy(false) }} onClose={() => { setCardSecret(null) }} />}
      <article className="panel">
        <p className="eyebrow">Step 1 of 2</p>
        <h2>{cardPaid ? 'First month paid' : 'Take the first month by card'}</h2>
        {cardPaid
          ? <p>The first month is paid and they are an active member. Now the Direct Debit.</p>
          : <><p>Hand them the tablet. The membership starts the moment the card payment goes through.</p>
            <button className="primary" disabled={payBusy || !!cardSecret} onClick={payByCard}>{payBusy ? 'Opening…' : 'Pay first month by card'}</button></>}
      </article>
      <article className="panel">
        <p className="eyebrow">Step 2 of 2</p>
        <h2>Set up their Direct Debit</h2>
        <p>{cardPaid ? 'They enter their bank details on the next screen. It takes about a minute, and it takes over from next month.' : 'Do the card payment first. The Direct Debit is set up after it.'}</p>
        <button className="primary" disabled={!cardPaid || payBusy} onClick={directDebit}>{payBusy && cardPaid ? 'Opening…' : 'Set up Direct Debit'}</button>
      </article>
      {payError && <p className="form-error">{payError}</p>}
      <article className="panel">
        <p className="eyebrow">Their app login</p>
        <p>They can log in to the app whenever they like. Tell them to create an account at app.ryfieldsgym.com with <strong>{member.email}</strong>, then choose “Already a member?” and give the same name. It links to this membership by itself.</p>
        <p><NavLink className="secondary" to={`/members?member=${member.memberId}`}>Open their profile</NavLink> <button type="button" className="secondary" onClick={another}>Sign up someone else</button></p>
      </article>
    </>
  }

  return <>
    <header className="page-head"><div><p className="eyebrow">Members</p><h1>Sign up in person</h1><p>Fill this in together. Then they pay the first month by card and set up their Direct Debit, all on this tablet.</p></div></header>
    <form className="panel signup-form" onSubmit={create}>
      <div className="form-grid"><label>First name<input required value={form.firstName} onChange={set('firstName')} /></label><label>Last name<input required value={form.lastName} onChange={set('lastName')} /></label></div>
      <div className="form-grid"><label>Date of birth<TypedDateInput value={form.dob} onChange={dob => setForm({ ...form, dob })} /></label><label>Mobile number<input required type="tel" value={form.phone} onChange={set('phone')} /></label></div>
      <label>Email {isTeen && <span className="fam-optional">optional for a teen</span>}<input required={!isTeen} type="email" value={form.email} onChange={set('email')} /></label>
      <label>Address<input required value={form.addressLine} onChange={set('addressLine')} /></label>
      <label>Postcode<input required value={form.postcode} onChange={set('postcode')} /></label>
      <fieldset><legend>Membership</legend><div className="registration-plans">{plans.map(item => <label className={form.membershipTypeId === item.id ? 'selected' : ''} key={item.id}>
        <input type="radio" name="plan" value={item.id} checked={form.membershipTypeId === item.id} onChange={() => setForm({ ...form, membershipTypeId: item.id })} />
        <span><strong>{item.name}</strong><small>{item.description}</small></span><b>£{(item.priceMinor / 100).toFixed(0)}/mo</b></label>)}</div></fieldset>
      {isTeen && <label>Their adult’s email (already a member)<input required type="email" value={form.adultEmail} onChange={set('adultEmail')} /><small className="field-hint">A teen membership sits under an adult who is already a member.</small></label>}
      <fieldset><legend>Emergency contact (next of kin)</legend><label>Name<input required value={form.nokName} onChange={set('nokName')} /></label>
        <div className="form-grid"><label>Relationship<input required value={form.nokRelationship} onChange={set('nokRelationship')} /></label><label>Phone<input required type="tel" value={form.nokPhone} onChange={set('nokPhone')} /></label></div></fieldset>
      <fieldset><legend>Health check (PAR-Q)</legend><p className="field-hint">Ask them each question. Tick yes where it applies.</p>
        {PARQ.map(([key, question]) => <label className="parq-row" key={key}><span>{question}</span><span className="parq-toggle"><input type="checkbox" checked={parq[key]} onChange={event => setParq({ ...parq, [key]: event.target.checked })} /> Yes</span></label>)}
        {anyParq && <label>Brief details<textarea required value={form.medicalDetails} onChange={set('medicalDetails')} /></label>}</fieldset>
      <label className="checkbox"><input type="checkbox" checked={marketing} onChange={event => setMarketing(event.target.checked)} /> <span>They are happy to hear about offers and news from the gym.</span></label>
      <label className="checkbox"><input required type="checkbox" checked={terms} onChange={event => setTerms(event.target.checked)} /> <span>They agree to the <a href="/terms" target="_blank" rel="noreferrer">terms &amp; conditions</a> and <a href="/privacy" target="_blank" rel="noreferrer">privacy notice</a>, and confirm the information above is accurate.</span></label>
      {error && <p className="form-error">{error}</p>}
      <button className="primary" disabled={busy || !terms}>{busy ? 'Saving…' : 'Next: take payment'}</button>
    </form>
  </>
}

// Where the bank's Direct Debit page sends them back to, on the gym tablet.
export function SignUpPaymentReturn() {
  return <>
    <header className="page-head"><div><p className="eyebrow">Sign up in person</p><h1>Direct Debit set up</h1><p>The bank details are in. It can take a minute or two to show as confirmed on their profile.</p></div></header>
    <article className="panel"><p><NavLink className="primary" to="/sign-up">Sign up someone else</NavLink> <NavLink className="secondary" to="/members">Back to members</NavLink></p></article>
  </>
}
