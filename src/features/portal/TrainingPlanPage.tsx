import { Check, ChevronRight, Dumbbell } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'

// A training plan written by the gym and attached to a member (members/{id}.trainingPlan).
export type TrainingPlan = {
  name: string
  intro?: string
  warmup?: { cardio?: string; mobility?: string }
  sets?: string[]
  tips?: string[]
  days: Array<{ day: string; title: string; mobility?: string[]; exercises: string[] }>
}

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const todayName = () => WEEK[new Date().getDay()]!
const dateKey = () => new Date().toISOString().slice(0, 10)

// Ticks are remembered on this phone for the day, so the plan can be followed through a session.
function useTicks(planName: string) {
  const storageKey = `ryfieldsPlanTicks:${planName}:${dateKey()}`
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) || '{}') } catch { return {} }
  })
  const toggle = (id: string) => setTicks(current => {
    const next = { ...current, [id]: !current[id] }
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* private browsing: ticks just last for this visit */ }
    return next
  })
  return { ticks, toggle }
}

export function TrainingPlanCard({ plan }: { plan?: TrainingPlan | null }) {
  if (!plan?.days?.length) return null
  const today = plan.days.find(day => day.day === todayName())
  return <NavLink className="panel plan-card" to="/training">
    <span className="plan-card-icon"><Dumbbell /></span>
    <span><small className="eyebrow">Your training plan</small><strong>{today ? `Today: ${today.title}` : 'Rest day today'}</strong><em>{plan.name}</em></span>
    <ChevronRight />
  </NavLink>
}

export function TrainingPlanPage({ plan }: { plan?: TrainingPlan | null }) {
  const days = plan?.days || []
  const today = todayName()
  const [chosen, setChosen] = useState(() => days.find(day => day.day === today)?.day || days[0]?.day || '')
  useEffect(() => { if (!days.some(day => day.day === chosen)) setChosen(days.find(day => day.day === today)?.day || days[0]?.day || '') }, [days, chosen, today])
  const { ticks, toggle } = useTicks(plan?.name || 'plan')
  const day = days.find(item => item.day === chosen)
  const items = useMemo(() => day ? ['Warm-up: cardio', 'Warm-up: mobility', ...day.exercises] : [], [day])
  const done = items.filter(item => ticks[`${chosen}:${item}`]).length

  if (!plan || !days.length) return <>
    <header className="page-head"><div><p className="eyebrow">Training</p><h1>Your training plan</h1><p>You don’t have a plan yet. Ask at the gym and we’ll write one for you.</p></div></header>
  </>

  return <>
    <header className="page-head"><div><p className="eyebrow">Training plan</p><h1>{plan.name}</h1>{plan.intro && <p>{plan.intro}</p>}</div></header>
    <div className="plan-days" role="tablist">
      {days.map(item => <button key={item.day} role="tab" aria-selected={item.day === chosen} className={item.day === chosen ? 'on' : ''} onClick={() => setChosen(item.day)}>
        <strong>{item.day.slice(0, 3)}</strong>{item.day === today && <small>Today</small>}
      </button>)}
    </div>
    {day && <>
      <article className="panel plan-day">
        <div className="plan-day-head"><div><p className="eyebrow">{day.day}</p><h2>{day.title}</h2></div><span className="plan-progress">{done} of {items.length}</span></div>
        <h3>Warm-up</h3>
        <ul className="plan-list">
          <li><button className={ticks[`${chosen}:Warm-up: cardio`] ? 'done' : ''} onClick={() => toggle(`${chosen}:Warm-up: cardio`)}><i><Check /></i><span><strong>Cardio</strong><small>{plan.warmup?.cardio || '5 minutes, easy pace'}</small></span></button></li>
          <li><button className={ticks[`${chosen}:Warm-up: mobility`] ? 'done' : ''} onClick={() => toggle(`${chosen}:Warm-up: mobility`)}><i><Check /></i><span><strong>Mobility</strong><small>{plan.warmup?.mobility || '5 minutes, slow and controlled'}{day.mobility?.length ? `: ${day.mobility.join(', ')}` : ''}</small></span></button></li>
        </ul>
        <h3>Exercises</h3>
        <ul className="plan-list">
          {day.exercises.map((exercise, index) => <li key={exercise}><button className={ticks[`${chosen}:${exercise}`] ? 'done' : ''} onClick={() => toggle(`${chosen}:${exercise}`)}><i><Check /></i><span><strong>{index + 1}. {exercise}</strong><small>3 sets</small></span></button></li>)}
        </ul>
      </article>
      {!!plan.sets?.length && <article className="panel plan-how"><p className="eyebrow">How to do each exercise</p><ol>{plan.sets.map(step => <li key={step}>{step}</li>)}</ol></article>}
      {!!plan.tips?.length && <article className="panel plan-how"><p className="eyebrow">Good to know</p><ul>{plan.tips.map(tip => <li key={tip}>{tip}</li>)}</ul></article>}
    </>}
  </>
}
