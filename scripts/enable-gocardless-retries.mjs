// Turns automatic retries on for live GoCardless subscriptions that were created
// without them. Without this flag a bounced payment is never re-presented, so the
// month is silently written off and we never see the money.
//
// It changes one setting and nothing else: no amount, no schedule, no money moves.
// Run it with `apply` to make the change; without, it only reports.
//
//   GOCARDLESS_ACCESS_TOKEN=... node scripts/enable-gocardless-retries.mjs
//   GOCARDLESS_ACCESS_TOKEN=... node scripts/enable-gocardless-retries.mjs apply
// Fall back to the key Netlify already holds, so nobody has to copy it around.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const fromNetlify = () => {
  try {
    const win = process.platform === 'win32'
    const cli = resolve(`node_modules/.bin/netlify${win ? '.cmd' : ''}`)
    return execFileSync(win ? `"${cli}"` : cli, ['env:get', 'GOCARDLESS_ACCESS_TOKEN'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: win }).trim()
  } catch { return '' }
}
const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim() || fromNetlify()
if (!token) { console.error('Could not find GOCARDLESS_ACCESS_TOKEN.'); process.exit(1) }
const base = token.startsWith('sandbox_') ? 'https://api-sandbox.gocardless.com' : 'https://api.gocardless.com'
const apply = process.argv.includes('apply')

// Only the subscriptions the app itself created. Anything older predates this bug
// and is left alone unless someone asks for it by hand.
const SINCE = process.env.SINCE || '2026-07-01'

const headers = {
  Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06',
  Accept: 'application/json', 'Content-Type': 'application/json',
}
const get = async path => {
  const res = await fetch(base + path, { headers })
  if (!res.ok) throw new Error(`${path} -> ${res.status}`)
  return res.json()
}
const all = async name => {
  const out = []
  let after = ''
  for (let page = 0; page < 40; page++) {
    const data = await get(`/${name}?limit=500${after ? `&after=${after}` : ''}`)
    out.push(...data[name])
    after = data.meta?.cursors?.after
    if (!after) break
  }
  return out
}

const [subscriptions, customers, mandates] = await Promise.all([all('subscriptions'), all('customers'), all('mandates')])
const customerById = new Map(customers.map(c => [c.id, c]))
const mandateById = new Map(mandates.map(m => [m.id, m]))
const nameOf = sub => {
  const customer = customerById.get(mandateById.get(sub.links?.mandate)?.links?.customer)
  return customer ? `${customer.given_name || ''} ${customer.family_name || ''}`.trim() : sub.id
}
const money = minor => `£${(Number(minor || 0) / 100).toFixed(2)}`

const targets = subscriptions.filter(s => s.status === 'active' && !s.retry_if_possible && String(s.created_at) >= SINCE)
const older = subscriptions.filter(s => s.status === 'active' && !s.retry_if_possible && String(s.created_at) < SINCE)

console.log(`Live subscriptions with retries off, created since ${SINCE}: ${targets.length}`)
for (const sub of targets) console.log(`   ${String(sub.created_at).slice(0, 10)}  ${money(sub.amount).padStart(7)}  ${nameOf(sub)}`)
if (older.length) {
  console.log(`\nOlder ones left alone (${older.length}):`)
  for (const sub of older) console.log(`   ${String(sub.created_at).slice(0, 10)}  ${money(sub.amount).padStart(7)}  ${nameOf(sub)}`)
}

if (!apply) { console.log('\nReport only. Add `apply` to switch retries on.'); process.exit(0) }

console.log('')
let changed = 0
for (const sub of targets) {
  const who = nameOf(sub)
  const res = await fetch(`${base}/subscriptions/${sub.id}`, {
    method: 'PUT', headers, body: JSON.stringify({ subscriptions: { retry_if_possible: true } }) })
  if (!res.ok) { console.log(`   FAILED  ${who}: ${res.status} ${(await res.text()).slice(0, 120)}`); continue }
  // Read it back, so we report what GoCardless actually holds rather than what we sent.
  const after = (await get(`/subscriptions/${sub.id}`)).subscriptions
  const intact = after.status === sub.status && after.amount === sub.amount
  console.log(`   ${after.retry_if_possible ? 'ON ' : 'NOT SET'}  ${money(after.amount).padStart(7)}  ${who}${intact ? '' : '   CHECK: amount or status moved'}`)
  if (after.retry_if_possible) changed++
}
const remaining = (await all('subscriptions')).filter(s => s.status === 'active' && !s.retry_if_possible)
console.log(`\nSwitched on: ${changed}`)
console.log(`Live subscriptions still without retries: ${remaining.length}`)
for (const sub of remaining) console.log(`   ${String(sub.created_at).slice(0, 10)}  ${money(sub.amount).padStart(7)}  ${nameOf(sub)}`)
