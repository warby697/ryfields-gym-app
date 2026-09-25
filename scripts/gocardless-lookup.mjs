// Looks up people in GoCardless by email and prints their mandates,
// subscriptions and recent payments. Read-only: it never changes anything there.
//
//   GOCARDLESS_ACCESS_TOKEN=... node scripts/gocardless-lookup.mjs a@b.com c@d.com
const token = (process.env.GOCARDLESS_ACCESS_TOKEN || '').trim()
if (!token) { console.error('Set GOCARDLESS_ACCESS_TOKEN first.'); process.exit(1) }
const base = token.startsWith('sandbox_') ? 'https://api-sandbox.gocardless.com' : 'https://api.gocardless.com'
const wanted = process.argv.slice(2).map(a => a.toLowerCase())
if (!wanted.length) { console.error('Give me one or more email addresses.'); process.exit(1) }

const gc = async path => {
  const res = await fetch(base + path, { headers: {
    Authorization: `Bearer ${token}`, 'GoCardless-Version': '2015-07-06', Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${(await res.text()).slice(0, 160)}`)
  return res.json()
}
const money = p => `£${(Number(p.amount || 0) / 100).toFixed(2)}`

// Walk the customer list; a small gym has few enough to page through.
const customers = []
let after = ''
for (let page = 0; page < 20; page++) {
  const data = await gc(`/customers?limit=500${after ? `&after=${after}` : ''}`)
  customers.push(...data.customers)
  after = data.meta?.cursors?.after
  if (!after) break
}
console.log(`${customers.length} customers in GoCardless\n`)

for (const email of wanted) {
  const matches = customers.filter(c => String(c.email || '').toLowerCase() === email)
  console.log(`=== ${email} ===`)
  if (!matches.length) { console.log('  no GoCardless customer with that address\n'); continue }
  for (const c of matches) {
    console.log(`  ${c.id}  ${c.given_name || ''} ${c.family_name || ''}  created ${String(c.created_at).slice(0, 10)}`)
    const mandates = (await gc(`/mandates?customer=${c.id}&limit=100`)).mandates
    for (const m of mandates) {
      console.log(`    mandate ${m.id}  status=${m.status}  created ${String(m.created_at).slice(0, 10)}`)
      const subs = (await gc(`/subscriptions?mandate=${m.id}&limit=100`)).subscriptions
      if (!subs.length) console.log('      no subscriptions on this mandate')
      for (const s of subs)
        console.log(`      subscription ${s.id}  ${money(s)} ${s.interval_unit}  status=${s.status}  "${s.name || ''}"${s.end_date ? `  ended ${s.end_date}` : ''}`)
    }
    const payments = (await gc(`/payments?customer=${c.id}&limit=20`)).payments
    console.log(`    recent payments (${payments.length}):`)
    for (const p of payments)
      console.log(`      ${String(p.charge_date)}  ${money(p)}  ${p.status}${p.description ? `  ${p.description}` : ''}`)
  }
  console.log('')
}
