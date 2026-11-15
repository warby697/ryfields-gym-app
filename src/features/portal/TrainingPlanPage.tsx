import { Check, ChevronRight, Dumbbell } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { httpsCallable } from '../../lib/netlifyFunctions'
import { firebaseConfigured, functions } from '../../lib/firebase'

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

type LoggedSet = { weight: number | null; reps: number | null }
type DayLog = { date: string; entries: Array<{ exercise: string; sets: LoggedSet[] }> }
type Logs = { loaded: boolean; today: string; days: DayLog[]; saved: (date: string, exercise: string, sets: LoggedSet[]) => void }

// The member's own weights and reps, read once and updated as they save.
function useWorkoutLogs(): Logs {
  const [state, setState] = useState<{ loaded: boolean; today: string; days: DayLog[] }>({ loaded: !firebaseConfigured, today: new Date().toISOString().slice(0, 10), days: [] })
  useEffect(() => {
    if (!firebaseConfigured) return
    let live = true
    httpsCallable(functions, 'getWorkoutLogs')({}).then(result => {
      const data = result.data as { logs: DayLog[]; today: string }
      if (live) setState({ loaded: true, today: data.today, days: data.logs })
    }).catch(() => { if (live) setState(current => ({ ...current, loaded: true })) })
    return () => { live = false }
  }, [])
  const saved = (date: string, exercise: string, sets: LoggedSet[]) => setState(current => {
    const others = current.days.filter(day => day.date !== date)
    const existing = current.days.find(day => day.date === date)
    const entries = [...(existing?.entries || []).filter(entry => entry.exercise !== exercise), ...(sets.length ? [{ exercise, sets }] : [])]
    return { ...current, days: [{ date, entries }, ...others].sort((a, b) => b.date.localeCompare(a.date)) }
  })
  return { ...state, saved }
}

const SET_ROWS = 3
const show = (set: LoggedSet) => [set.weight !== null ? `${set.weight}kg` : '', set.reps !== null ? `${set.reps} reps` : ''].filter(Boolean).join(' x ')

function ExerciseRow({ exercise, index, done, onTick, logs }: { exercise: string; index: number; done: boolean; onTick: () => void; logs: Logs }) {
  const [open, setOpen] = useState(false)
  const todays = logs.days.find(day => day.date === logs.today)?.entries.find(entry => entry.exercise === exercise)?.sets || []
  const last = logs.days.find(day => day.date !== logs.today && day.entries.some(entry => entry.exercise === exercise))
  const lastSets = last?.entries.find(entry => entry.exercise === exercise)?.sets || []
  const [rows, setRows] = useState<Array<{ weight: string; reps: string }>>([])
  const [message, setMessage] = useState('')
  // Fill the boxes from what is already saved for today, once the saved numbers have arrived.
  useEffect(() => {
    if (!logs.loaded) return
    const count = Math.max(SET_ROWS, todays.length)
    setRows(Array.from({ length: count }, (_, i) => ({ weight: todays[i]?.weight != null ? String(todays[i]!.weight) : '', reps: todays[i]?.reps != null ? String(todays[i]!.reps) : '' })))
  }, [logs.loaded]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (i: number, field: 'weight' | 'reps', value: string) => setRows(current => current.map((row, at) => at === i ? { ...row, [field]: value } : row))
  async function save(next = rows) {
    const sets = next.map(row => ({ weight: row.weight.trim() === '' ? null : Number(row.weight), reps: row.reps.trim() === '' ? null : Number(row.reps) }))
    if (sets.some(set => (set.weight !== null && !(set.weight >= 0)) || (set.reps !== null && !(set.reps >= 0)))) { setMessage('Numbers only, please'); return }
    try {
      await httpsCallable(functions, 'saveWorkoutSets')({ exercise, sets })
      let trimmed = sets.slice(); while (trimmed.length && trimmed[trimmed.length - 1]!.weight === null && trimmed[trimmed.length - 1]!.reps === null) trimmed = trimmed.slice(0, -1)
      logs.saved(logs.today, exercise, trimmed)
      setMessage('Saved')
    } catch { setMessage('Could not save. Check your signal and try again.') }
  }
  const filled = rows.filter(row => row.weight !== '' || row.reps !== '').length

  return <li className="plan-exercise">
    <div className="plan-exercise-top">
      <button className={`plan-tick${done ? ' done' : ''}`} onClick={onTick} aria-label={`Mark ${exercise} ${done ? 'not done' : 'done'}`}><i><Check /></i></button>
      <button className="plan-exercise-name" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        <span><strong>{index + 1}. {exercise}</strong><small>{filled ? `${filled} of ${rows.length} sets logged` : lastSets.length ? `Last time: ${show(lastSets[lastSets.length - 1]!)}` : '3 sets'}</small></span>
        <ChevronRight className={open ? 'open' : ''} />
      </button>
    </div>
    {open && <div className="plan-sets">
      {!!lastSets.length && <p className="plan-last">Last time ({new Date(`${last!.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}): {lastSets.map(show).join(', ')}</p>}
      <div className="plan-set-head"><span>Set</span><span>Weight (kg)</span><span>Reps</span></div>
      {rows.map((row, i) => <div className="plan-set" key={i}>
        <b>{i + 1}</b>
        <input inputMode="decimal" aria-label={`Set ${i + 1} weight in kilos`} placeholder={lastSets[i]?.weight != null ? String(lastSets[i]!.weight) : 'kg'} value={row.weight} onChange={e => change(i, 'weight', e.target.value)} onBlur={() => save()} />
        <input inputMode="numeric" aria-label={`Set ${i + 1} reps`} placeholder={lastSets[i]?.reps != null ? String(lastSets[i]!.reps) : 'reps'} value={row.reps} onChange={e => change(i, 'reps', e.target.value)} onBlur={() => save()} />
      </div>)}
      <div className="plan-set-foot">
        <button className="secondary compact" onClick={() => setRows(current => [...current, { weight: '', reps: '' }])}>Add a set</button>
        <small>{message || 'Saves as you go'}</small>
      </div>
    </div>}
  </li>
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
  const logs = useWorkoutLogs()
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
          {day.exercises.map((exercise, index) => <ExerciseRow key={exercise} index={index} exercise={exercise} done={!!ticks[`${chosen}:${exercise}`]} onTick={() => toggle(`${chosen}:${exercise}`)} logs={logs} />)}
        </ul>
      </article>
      {!!plan.sets?.length && <article className="panel plan-how"><p className="eyebrow">How to do each exercise</p><ol>{plan.sets.map(step => <li key={step}>{step}</li>)}</ol></article>}
      {!!plan.tips?.length && <article className="panel plan-how"><p className="eyebrow">Good to know</p><ul>{plan.tips.map(tip => <li key={tip}>{tip}</li>)}</ul></article>}
    </>}
  </>
}
