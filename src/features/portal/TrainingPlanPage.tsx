import { Check, ChevronDown, ChevronRight, ChevronUp, Dumbbell } from 'lucide-react'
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
  days: Array<{ day: string; title: string; mobility?: string[]; exercises: string[]; swaps?: Array<{ now: string; was: string }>; added?: string[] }>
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

// Heavier top set, or more reps at the same weight, counts as progress.
function progress(previous: LoggedSet[], current: LoggedSet[]): 'up' | 'same' | 'down' | null {
  const best = (sets: LoggedSet[]) => sets.reduce<LoggedSet | null>((top, set) => {
    if (set.weight === null && set.reps === null) return top
    if (!top) return set
    const a = set.weight ?? 0, b = top.weight ?? 0
    return a > b || (a === b && (set.reps ?? 0) > (top.reps ?? 0)) ? set : top
  }, null)
  const before = best(previous), now = best(current)
  if (!before || !now) return null
  const w1 = before.weight ?? 0, w2 = now.weight ?? 0
  if (w2 !== w1) return w2 > w1 ? 'up' : 'down'
  const r1 = before.reps ?? 0, r2 = now.reps ?? 0
  return r2 === r1 ? 'same' : r2 > r1 ? 'up' : 'down'
}
const PROGRESS_TEXT = { up: 'Up on last time', same: 'Same as last time', down: 'Down on last time' } as const

const IDEAS: Array<[RegExp, string[]]> = [
  [/shoulder/i, ['Dumbbell shoulder press', 'Arnold press', 'Upright row', 'Cable lateral raise', 'Reverse pec deck', 'Machine shoulder press']],
  [/back/i, ['Seated cable row', 'Single arm dumbbell row', 'Straight arm pulldown', 'Close grip pulldown', 'Machine row', 'Assisted pull-ups']],
  [/chest/i, ['Dumbbell bench press', 'Incline dumbbell press', 'Pec deck', 'Machine chest press', 'Cable crossover', 'Push-ups']],
  [/bicep/i, ['Hammer curls', 'Preacher curl', 'Cable curl', 'Incline dumbbell curl', 'EZ bar curl']],
  [/tricep/i, ['Skull crushers', 'Rope pushdown', 'Overhead dumbbell extension', 'Dips (assisted)', 'Close grip bench press']],
  [/leg|glute|quad/i, ['Goblet squat', 'Hack squat', 'Romanian deadlift', 'Walking lunges', 'Hip thrust', 'Lying leg curl']],
]
const ideasFor = (title: string) => [...new Set(IDEAS.filter(([match]) => match.test(title)).flatMap(([, list]) => list))]
const show = (set: LoggedSet) => [set.weight !== null ? `${set.weight}kg` : '', set.reps !== null ? `${set.reps} reps` : ''].filter(Boolean).join(' x ')

type PlanChange = (call: string, data: object, undo: { call: string; data: object }, text: string) => Promise<string>

function ExerciseRow({ exercise, index, done, onTick, logs, dayName, dayTitle, was, added, onChange, canUp, canDown }: { exercise: string; index: number; done: boolean; onTick: () => void; logs: Logs; dayName: string; dayTitle: string; was?: string; added?: boolean; onChange: PlanChange; canUp: boolean; canDown: boolean }) {
  const move = (direction: 'up' | 'down') => onChange('movePlanExercise', { day: dayName, name: exercise, direction }, { call: 'movePlanExercise', data: { day: dayName, name: exercise, direction: direction === 'up' ? 'down' : 'up' } }, `Moved ${exercise} ${direction}.`)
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
  const past = logs.days.filter(day => day.date !== logs.today).flatMap(day => { const sets = day.entries.find(entry => entry.exercise === exercise)?.sets; return sets?.length ? [{ date: day.date, sets }] : [] }).slice(0, 8)
  const todaysProgress = progress(lastSets, todays)
  const [showHistory, setShowHistory] = useState(false), [swapping, setSwapping] = useState(false), [swapTo, setSwapTo] = useState(''), [swapBusy, setSwapBusy] = useState(false), [swapMessage, setSwapMessage] = useState('')
  async function swap(to: string) {
    setSwapBusy(true); setSwapMessage('')
    const problem = await onChange('swapPlanExercise', { day: dayName, from: exercise, to }, { call: 'swapPlanExercise', data: { day: dayName, from: to.trim().replace(/\s+/g, ' '), to: exercise } }, `Changed ${exercise} to ${to.trim()}.`)
    setSwapMessage(problem); setSwapBusy(false)
  }
  async function remove() {
    setSwapBusy(true); setSwapMessage('')
    const problem = await onChange('removePlanExercise', { day: dayName, name: exercise }, { call: 'addPlanExercise', data: { day: dayName, name: exercise, at: index } }, `Deleted ${exercise}.`)
    setSwapMessage(problem); setSwapBusy(false)
  }
  const filled = rows.filter(row => row.weight !== '' || row.reps !== '').length

  return <li className="plan-exercise">
    <div className="plan-exercise-top">
      <button className={`plan-tick${done ? ' done' : ''}`} onClick={onTick} aria-label={`Mark ${exercise} ${done ? 'not done' : 'done'}`}><i><Check /></i></button>
      <button className="plan-exercise-name" onClick={() => setOpen(value => !value)} aria-expanded={open}>
        <span><strong>{index + 1}. {exercise}</strong><small>{filled ? `${filled} of ${rows.length} sets logged` : '3 sets'}</small></span>
        <ChevronRight className={open ? 'open' : ''} />
      </button>
      <span className="plan-move">
        <button aria-label={`Move ${exercise} up`} disabled={!canUp} onClick={() => move('up')}><ChevronUp /></button>
        <button aria-label={`Move ${exercise} down`} disabled={!canDown} onClick={() => move('down')}><ChevronDown /></button>
      </span>
    </div>
    {open && <div className="plan-sets">
      <div className="plan-set-head"><span>Set</span><span>Weight (kg)</span><span>Reps</span><span className="plan-prev-head">{last ? new Date(`${last.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</span></div>
      {rows.map((row, i) => <div className="plan-set" key={i}>
        <b>{i + 1}</b>
        <input inputMode="decimal" aria-label={`Set ${i + 1} weight in kilos`} placeholder="kg" value={row.weight} onChange={e => change(i, 'weight', e.target.value)} onBlur={() => save()} />
        <input inputMode="numeric" aria-label={`Set ${i + 1} reps`} placeholder="reps" value={row.reps} onChange={e => change(i, 'reps', e.target.value)} onBlur={() => save()} />
        <span className="plan-prev">{lastSets[i] ? [lastSets[i]!.weight ?? '-', lastSets[i]!.reps ?? '-'].join(' x ') : ''}</span>
      </div>)}
      <div className="plan-set-foot">
        <button className="secondary compact" onClick={() => setRows(current => [...current, { weight: '', reps: '' }])}>Add a set</button>
        <small>{message || 'Saves as you go'}</small>
      </div>
      {!!todaysProgress && !!lastSets.length && <p className={`plan-progress-note ${todaysProgress}`}>{PROGRESS_TEXT[todaysProgress]}</p>}
      <button className="plan-fold" aria-expanded={showHistory} onClick={() => setShowHistory(value => !value)}><span>Your history{past.length ? ` (${past.length})` : ''}</span><ChevronRight className={showHistory ? 'open' : ''} /></button>
      {showHistory && (past.length ? <ul className="plan-history">{past.map((session, i) => {
        const trend = progress(past[i + 1]?.sets || [], session.sets)
        return <li key={session.date}><span>{new Date(`${session.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span><span>{session.sets.map(show).join(', ')}</span>{i < past.length - 1 && trend && <em className={trend} title={PROGRESS_TEXT[trend]}>{trend === 'up' ? '▲' : trend === 'down' ? '▼' : '='}</em>}</li>
      })}</ul> : <p className="plan-last">Nothing logged yet. Your numbers will build up here week by week.</p>)}
      <h4 className="plan-sub">Change this exercise</h4>
      {!swapping ? <div className="plan-swap-actions">
        <button className="secondary compact" onClick={() => setSwapping(true)}>Swap for another</button>
        {was && <button className="secondary compact" disabled={swapBusy} onClick={() => swap(was)}>Put back {was}</button>}
        <button className="secondary compact plan-delete" disabled={swapBusy} onClick={remove}>Delete exercise</button>
      </div> : <div className="plan-swap">
        <input list={`ideas-${index}`} placeholder="Type or pick an exercise" value={swapTo} onChange={e => setSwapTo(e.target.value)} maxLength={60} />
        <datalist id={`ideas-${index}`}>{ideasFor(dayTitle).map(idea => <option key={idea} value={idea} />)}</datalist>
        <div className="plan-swap-actions"><button className="primary compact" disabled={swapBusy || !swapTo.trim()} onClick={() => swap(swapTo)}>Swap</button><button className="secondary compact" onClick={() => { setSwapping(false); setSwapTo('') }}>Cancel</button></div>
        <small>Your history stays with each exercise. This only changes your own plan.</small>
      </div>}
      {!!swapMessage && <p className="form-error">{swapMessage}</p>}
    </div>}
  </li>
}

// Changes made "just today" are kept apart and only count on the day they were made.
export type PlanToday = { date: string; plan: TrainingPlan } | null | undefined
const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
// Members with no plan from the gym get a blank week to fill in themselves.
const BLANK_PLAN: TrainingPlan = { name: 'My training plan', days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => ({ day, title: 'Workout', exercises: [] })) }
export const hasOwnPlan = (plan: TrainingPlan | null | undefined) => !!plan?.days?.length
export const effectivePlan = (plan: TrainingPlan | null | undefined, planToday: PlanToday): TrainingPlan => (planToday?.date === londonToday() && planToday.plan ? planToday.plan : hasOwnPlan(plan) ? plan! : BLANK_PLAN)

export function TrainingPlanCard({ plan: base, planToday }: { plan?: TrainingPlan | null; planToday?: PlanToday }) {
  const plan = effectivePlan(base, planToday)
  const today = plan.days.find(day => day.day === todayName())
  const started = hasOwnPlan(base) || !!planToday
  return <NavLink className="panel plan-card" to="/training">
    <span className="plan-card-icon"><Dumbbell /></span>
    <span><small className="eyebrow">Your training plan</small><strong>{started ? (today?.exercises.length ? `Today: ${today.title}` : 'Rest day today') : 'Build and track your own workouts'}</strong><em>{started ? plan.name : 'Add your exercises and log your weights'}</em></span>
    <ChevronRight />
  </NavLink>
}

export function TrainingPlanPage({ plan: base, planToday }: { plan?: TrainingPlan | null; planToday?: PlanToday }) {
  const plan = effectivePlan(base, planToday)
  const days = plan?.days || []
  // Do changes last for today only, or for every week from now on? Remembered on this phone.
  const [scope, setScopeState] = useState<'today' | 'always'>(() => { const fallback = hasOwnPlan(base) ? 'today' : 'always'; try { const saved = localStorage.getItem('ryfieldsPlanScope'); return saved === 'always' || saved === 'today' ? saved : fallback } catch { return fallback } })
  const setScope = (value: 'today' | 'always') => { setScopeState(value); try { localStorage.setItem('ryfieldsPlanScope', value) } catch { /* fine without it */ } }
  const today = todayName()
  const [chosen, setChosen] = useState(() => days.find(day => day.day === today)?.day || days[0]?.day || '')
  useEffect(() => { if (!days.some(day => day.day === chosen)) setChosen(days.find(day => day.day === today)?.day || days[0]?.day || '') }, [days, chosen, today])
  const { ticks, toggle } = useTicks(plan?.name || 'plan')
  const logs = useWorkoutLogs()
  const day = days.find(item => item.day === chosen)
  // Every change to the plan leaves an Undo bar at the top, so a slip is one tap to fix.
  const [undo, setUndo] = useState<{ text: string; call: string; data: object } | null>(null)
  const [undoMessage, setUndoMessage] = useState(''), [adding, setAdding] = useState(false), [addName, setAddName] = useState(''), [addBusy, setAddBusy] = useState(false), [addMessage, setAddMessage] = useState('')
  const change: PlanChange = async (call, data, back, text) => {
    try { await httpsCallable(functions, call)({ ...data, scope }); setUndo({ text: `${text} ${scope === 'today' ? '(today only)' : '(every week)'}`, call: back.call, data: { ...back.data, scope } }); setUndoMessage(''); return '' } catch (error) { return error instanceof Error && error.message ? error.message : 'Could not change that. Try again.' }
  }
  async function runUndo() {
    if (!undo) return
    const pending = undo
    setUndo(null)
    try { await httpsCallable(functions, pending.call)(pending.data) } catch { setUndoMessage('Could not undo that. Try again.') }
  }
  const [renaming, setRenaming] = useState(false), [dayTitle, setDayTitle] = useState('')
  async function saveTitle() {
    const title = dayTitle.trim()
    if (!title || !day) return
    const problem = await change('renamePlanDay', { day: day.day, title }, { call: 'renamePlanDay', data: { day: day.day, title: day.title } }, `Renamed ${day.day} to ${title}.`)
    if (problem) setUndoMessage(problem); else setRenaming(false)
  }
  async function addExercise() {
    setAddBusy(true); setAddMessage('')
    const name = addName.trim().replace(/\s+/g, ' ')
    const problem = await change('addPlanExercise', { day: chosen, name }, { call: 'removePlanExercise', data: { day: chosen, name } }, `Added ${name}.`)
    setAddMessage(problem); setAddBusy(false)
    if (!problem) { setAdding(false); setAddName('') }
  }
  const items = useMemo(() => day ? ['Warm-up: cardio', 'Warm-up: mobility', ...day.exercises] : [], [day])
  const done = items.filter(item => ticks[`${chosen}:${item}`]).length

  return <>
    <header className="page-head"><div><p className="eyebrow">Training plan</p><h1>{plan.name}</h1>{plan.intro && <p>{plan.intro}</p>}</div></header>
    {(!!undo || !!undoMessage) && <div className="plan-undo" role="status"><span>{undoMessage || undo?.text}</span>{!!undo && <button onClick={runUndo}>Undo</button>}<button className="plan-undo-x" aria-label="Dismiss" onClick={() => { setUndo(null); setUndoMessage('') }}>×</button></div>}
    <div className="plan-days" role="tablist">
      {days.map(item => <button key={item.day} role="tab" aria-selected={item.day === chosen} className={item.day === chosen ? 'on' : ''} onClick={() => setChosen(item.day)}>
        <strong>{item.day.slice(0, 3)}</strong>{item.day === today && <small>Today</small>}
      </button>)}
    </div>
    {day && <>
      <article className="panel plan-day">
        <div className="plan-day-head"><div><p className="eyebrow">{day.day}</p>{renaming ? <div className="plan-rename"><input value={dayTitle} maxLength={40} autoFocus onChange={e => setDayTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveTitle() }} /><button className="primary compact" disabled={!dayTitle.trim()} onClick={saveTitle}>Save</button><button className="secondary compact" onClick={() => setRenaming(false)}>Cancel</button></div> : <h2>{day.title} <button className="plan-edit" onClick={() => { setDayTitle(day.title === 'Workout' ? '' : day.title); setRenaming(true) }}>Rename</button></h2>}</div><span className="plan-progress">{done} of {items.length}</span></div>
        <h3>Warm-up</h3>
        <ul className="plan-list">
          <li><button className={ticks[`${chosen}:Warm-up: cardio`] ? 'done' : ''} onClick={() => toggle(`${chosen}:Warm-up: cardio`)}><i><Check /></i><span><strong>Cardio</strong><small>{plan.warmup?.cardio || '5 minutes, easy pace'}</small></span></button></li>
          <li><button className={ticks[`${chosen}:Warm-up: mobility`] ? 'done' : ''} onClick={() => toggle(`${chosen}:Warm-up: mobility`)}><i><Check /></i><span><strong>Mobility</strong><small>{plan.warmup?.mobility || '5 minutes, slow and controlled'}{day.mobility?.length ? `: ${day.mobility.join(', ')}` : ''}</small></span></button></li>
        </ul>
        <h3>Exercises</h3>
        <div className="plan-scope" role="radiogroup" aria-label="When do your changes apply?">
          <span>Changes apply</span>
          <button role="radio" aria-checked={scope === 'today'} className={scope === 'today' ? 'on' : ''} onClick={() => setScope('today')}>Just today</button>
          <button role="radio" aria-checked={scope === 'always'} className={scope === 'always' ? 'on' : ''} onClick={() => setScope('always')}>Every week</button>
        </div>
        {!day.exercises.length && <p className="plan-empty">Nothing here yet. Add an exercise to build your workout, then log your weights as you go.</p>}
        <ul className="plan-list">
          {day.exercises.map((exercise, index) => <ExerciseRow key={exercise} index={index} exercise={exercise} dayName={chosen} dayTitle={day.title} was={day.swaps?.find(swap => swap.now === exercise)?.was} added={day.added?.includes(exercise)} onChange={change} canUp={index > 0} canDown={index < day.exercises.length - 1} done={!!ticks[`${chosen}:${exercise}`]} onTick={() => toggle(`${chosen}:${exercise}`)} logs={logs} />)}
        </ul>
        {!adding ? <button className="secondary compact plan-add" onClick={() => setAdding(true)}>Add an exercise</button> : <div className="plan-swap plan-add-box">
          <input list="ideas-add" placeholder="Type or pick an exercise" value={addName} onChange={e => setAddName(e.target.value)} maxLength={60} />
          <datalist id="ideas-add">{ideasFor(day.title).map(idea => <option key={idea} value={idea} />)}</datalist>
          <div className="plan-swap-actions"><button className="primary compact" disabled={addBusy || !addName.trim()} onClick={addExercise}>Add</button><button className="secondary compact" onClick={() => { setAdding(false); setAddName(''); setAddMessage('') }}>Cancel</button></div>
          {!!addMessage && <p className="form-error">{addMessage}</p>}
        </div>}
      </article>
      {!!plan.sets?.length && <article className="panel plan-how"><p className="eyebrow">How to do each exercise</p><ol>{plan.sets.map(step => <li key={step}>{step}</li>)}</ol></article>}
      {!!plan.tips?.length && <article className="panel plan-how"><p className="eyebrow">Good to know</p><ul>{plan.tips.map(tip => <li key={tip}>{tip}</li>)}</ul></article>}
    </>}
  </>
}
