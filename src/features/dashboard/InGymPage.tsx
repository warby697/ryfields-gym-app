import { ArrowLeft, DoorOpen } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { db, firebaseConfigured } from '../../lib/firebase'
import { reportDataError } from '../../lib/appStatus'

const DAYS_BACK = 7
const dayStart = (offset = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - offset); return d }

type Visit = {
  id: string; memberId?: string; memberName?: string; method?: string
  checkedInAt: Date; checkedOutAt: Date | null; scheduledCheckoutAt: Date | null
  entitlement?: string; visitType?: string; classSessionIds?: string[]
  countsTowardOccupancy?: boolean
}
type Failure = { id: string; memberName?: string | null; memberNumber?: string | null; reason?: string; method?: string; at: Date }
type SessionLite = { id: string; name: string; startsAt: Date; endsAt: Date }

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dayName = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
const howLong = (from: Date) => {
  const mins = Math.max(0, Math.round((Date.now() - from.getTime()) / 60000))
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`
}
// The kiosk's name search runs through the same call staff use, so this only
// tells us how they were found, not who did it. Most of these are the member
// themselves tapping their name on the tablet.
const arrivedBy = (method?: string) => method === 'staff_search' ? 'typed their name in' : method === 'venue_qr' ? 'scanned the code' : ''

export function InGymPage() {
  const [visits, setVisits] = useState<Visit[]>([])
  const [failures, setFailures] = useState<Failure[]>([])
  const [sessions, setSessions] = useState<SessionLite[]>([])
  // Re-render on a timer so "in for 40 min" does not go stale while it is on screen.
  const [, setTick] = useState(0)
  useEffect(() => { const t = window.setInterval(() => setTick(n => n + 1), 60000); return () => window.clearInterval(t) }, [])

  useEffect(() => {
    if (!firebaseConfigured) return
    const since = dayStart(DAYS_BACK - 1)
    const off = [
      onSnapshot(query(collection(db, 'visits'), where('checkedInAt', '>=', since)),
        snap => setVisits(snap.docs.map(d => {
          const v = d.data()
          return {
            id: d.id, memberId: v.memberId, memberName: v.memberName, method: v.method,
            checkedInAt: v.checkedInAt.toDate(), checkedOutAt: v.checkedOutAt?.toDate?.() || null,
            scheduledCheckoutAt: v.scheduledCheckoutAt?.toDate?.() || null,
            entitlement: v.entitlement, visitType: v.visitType,
            classSessionIds: v.classSessionIds || [], countsTowardOccupancy: v.countsTowardOccupancy,
          } as Visit
        })), error => reportDataError('gym visits', error)),
      onSnapshot(query(collection(db, 'checkInFailures'), where('at', '>=', since)),
        snap => setFailures(snap.docs.map(d => ({ id: d.id, ...d.data(), at: d.get('at').toDate() }) as Failure)),
        error => reportDataError('check-in problems', error)),
      onSnapshot(query(collection(db, 'classSessions'), where('startsAt', '>=', since)),
        snap => setSessions(snap.docs.map(d => {
          const startsAt = d.get('startsAt').toDate()
          const mins = Number(d.get('durationMinutes') || 60)
          return { id: d.id, name: String(d.get('nameSnapshot') || 'Class'), startsAt, endsAt: new Date(startsAt.getTime() + mins * 60000) }
        })), error => reportDataError('the class timetable', error)),
    ]
    return () => off.forEach(fn => fn())
  }, [])

  const sessionById = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions])
  const classNameFor = (v: Visit) => (v.classSessionIds || []).map(id => sessionById.get(id)?.name).filter(Boolean).join(', ')

  // Still here: not checked out, and not past the hour we would have checked them out.
  const inNow = useMemo(() => visits
    .filter(v => !v.checkedOutAt && (!v.scheduledCheckoutAt || v.scheduledCheckoutAt.getTime() > Date.now()))
    .sort((a, b) => b.checkedInAt.getTime() - a.checkedInAt.getTime()), [visits, sessions])

  const inClassNow = useMemo(() => inNow.filter(v => {
    const live = (v.classSessionIds || []).some(id => {
      const s = sessionById.get(id)
      return s && s.startsAt.getTime() <= Date.now() && s.endsAt.getTime() > Date.now()
    })
    return live || (v.visitType === 'class' && !v.classSessionIds?.length)
  }), [inNow, sessionById])
  const inClassIds = new Set(inClassNow.map(v => v.id))
  const inGymOnly = inNow.filter(v => !inClassIds.has(v.id))

  // Everything that happened at the door, whether it worked or not, newest first.
  type Entry = { id: string; at: Date; ok: boolean; who: string; detail: string }
  const days = useMemo(() => {
    const entries: Entry[] = [
      ...visits.map(v => ({
        id: `v-${v.id}`, at: v.checkedInAt, ok: true, who: v.memberName || 'Member',
        detail: [classNameFor(v) || (v.visitType === 'class' ? 'Class' : 'Gym'), arrivedBy(v.method)].filter(Boolean).join(' · '),
      })),
      ...failures.map(f => ({
        id: `f-${f.id}`, at: f.at, ok: false, who: f.memberName || 'Unknown person',
        detail: [f.memberNumber || '', f.reason || 'Turned away'].filter(Boolean).join(' · '),
      })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime())

    return Array.from({ length: DAYS_BACK }, (_, i) => {
      const from = dayStart(i), to = dayStart(i - 1)
      const mine = entries.filter(e => e.at >= from && e.at < to)
      return { key: from.toISOString().slice(0, 10), label: i === 0 ? 'Today' : i === 1 ? 'Yesterday' : dayName.format(from), from, entries: mine }
    }).filter(d => d.entries.length || d.key === dayStart(0).toISOString().slice(0, 10))
  }, [visits, failures, sessionById])

  const todayCounts = days[0] ? { ok: days[0].entries.filter(e => e.ok).length, no: days[0].entries.filter(e => !e.ok).length } : { ok: 0, no: 0 }

  const person = (v: Visit, extra?: string) => <li key={v.id}>
    <strong>{v.memberName || 'Member'}</strong>
    <span>In since {clock.format(v.checkedInAt)} · {howLong(v.checkedInAt)}</span>
    <small>{extra || arrivedBy(v.method)}</small>
  </li>

  return <>
    <NavLink className="back-button" to="/"><ArrowLeft /> Back to dashboard</NavLink>
    <header className="page-head">
      <div>
        <p className="eyebrow">Door</p>
        <h1>In the gym</h1>
        <p>Who is here now, who came in today, and everyone turned away at the door.</p>
      </div>
    </header>

    <section className="ingym-top">
      <article className="panel">
        <p className="eyebrow">Right now</p>
        <h2>{inGymOnly.length} in the gym</h2>
        {inGymOnly.length ? <ul className="ingym-people">{inGymOnly.map(v => person(v))}</ul>
          : <p className="muted">Nobody in the gym at the moment.</p>}
      </article>
      <article className="panel">
        <p className="eyebrow">Right now</p>
        <h2>{inClassNow.length} in a class</h2>
        {inClassNow.length ? <ul className="ingym-people">{inClassNow.map(v => person(v, classNameFor(v) || 'Class'))}</ul>
          : <p className="muted">No class running at the moment.</p>}
      </article>
    </section>

    <article className="panel ingym-log">
      <p className="eyebrow">The last {DAYS_BACK} days</p>
      <h2>{todayCounts.ok} in today{todayCounts.no ? `, ${todayCounts.no} turned away` : ''}</h2>
      <p className="muted ingym-note">Every attempt at the door, in order. Scroll for the days before.</p>
      <div className="ingym-scroll">
        {days.map(day => <section className="ingym-day" key={day.key}>
          <h3>{day.label}<span>{day.entries.filter(e => e.ok).length} in{day.entries.some(e => !e.ok) ? ` · ${day.entries.filter(e => !e.ok).length} turned away` : ''}</span></h3>
          {day.entries.length ? <ul>{day.entries.map(e => <li className={e.ok ? 'ok' : 'no'} key={e.id}>
            <time>{clock.format(e.at)}</time>
            <span><strong>{e.who}</strong><small>{e.detail}</small></span>
            <i aria-hidden>{e.ok ? '✓' : '✕'}</i>
          </li>)}</ul> : <p className="muted">Nobody in.</p>}
        </section>)}
      </div>
    </article>

    {!firebaseConfigured && <p className="muted"><DoorOpen size={14} /> Demo mode: no live door data.</p>}
  </>
}
