// Run before publishing: node scripts/check-prices.mjs
// Compares the live prices (membership types + systemConfig/prices) with the typed fallbacks in
// functions/src/shared/pricing.ts. If they differ, update DEFAULT_PRICES so the fallbacks the
// website and app show for a moment never disagree with the real prices.
import { initializeApp, applicationDefault } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { DEFAULT_PRICES, loadPrices, pounds } from '../functions/lib/shared/pricing.js'
initializeApp({ credential: applicationDefault() })
const live = await loadPrices(getFirestore())
const rows = []
for (const [id, v] of Object.entries(live.plans)) rows.push([`plan ${id}`, v, DEFAULT_PRICES.plans[id]])
for (const k of ['dropInMinor', 'personalTrainingMinor', 'ptBlock5Minor', 'ptBlock10Minor', 'depositMinor']) rows.push([k, live[k], DEFAULT_PRICES[k]])
let bad = 0
for (const [name, l, d] of rows) { const ok = l === d; if (!ok) bad++; console.log(ok ? 'ok      ' : 'DIFFERENT', name.padEnd(24), 'live', pounds(l), ' fallback', d === undefined ? 'none' : pounds(d)) }
console.log(bad ? `\n${bad} price(s) differ: update DEFAULT_PRICES.` : '\nAll fallbacks match the live prices.')
process.exit(bad ? 1 : 0)
