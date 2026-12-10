import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PRICES, pounds } from '../functions/src/shared/pricing'

// Prices are typed in ONE place: functions/src/shared/pricing.ts (DEFAULT_PRICES), and edited
// in the membershipTypes collection / systemConfig/prices. Everything else reads from there:
// the app (usePrices), the emails and payment code (loadPrices), the website (/prices.js).
// This test fails if someone types a price (like "£30") anywhere else, so a price change can
// never be missed in one corner again.

const ROOTS = ['src', 'functions/src', 'netlify/functions', 'public/home', 'public/join']
const SKIP_DIR = /(^|[\/])(node_modules|lib|transform|games?|assets)([\/]|$)/
const SKIP_FILE = /(\.test\.|\.d\.ts$|pricing\.ts$|\.(png|jpg|svg|webp|glb|woff2?)$)/
// Not prices we charge: a free-event hint, the cash-banking pocket fee, the demo dashboard and the lead-offer wording Paul edits by hand.
const ALLOWED = [/£0\b/, /cash-admin-fee|from your pocket/, /Monthly income/, /DEFAULT_OFFER\s*=/]

const p = DEFAULT_PRICES
const WEBSITE_DEFAULTS: Record<string, number> = {
  gym: p.plans.gym!, gym_plus: p.plans.gym_plus!, annual: p.plans.annual!, family: p.plans.family!, family_plus: p.plans.family_plus!,
  drop: p.dropInMinor, pt: p.personalTrainingMinor, pt5: p.ptBlock5Minor, pt10: p.ptBlock10Minor,
  pt5each: p.ptBlock5Minor / 5, pt10each: p.ptBlock10Minor / 10, deposit: p.depositMinor, saving: 12 * p.plans.gym! - p.plans.annual!,
}

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const f = join(dir, name)
    if (SKIP_DIR.test(f)) continue
    if (statSync(f).isDirectory()) out.push(...files(f))
    else if (!SKIP_FILE.test(f) && /\.(ts|tsx|js|html)$/.test(f)) out.push(f)
  }
  return out
}

describe('prices are typed in one place only', () => {
  it('has no pound amounts typed into the code or website pages', () => {
    const found: string[] = []
    for (const root of ROOTS) for (const file of files(root)) {
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*|<!--)/.test(line) || ALLOWED.some(a => a.test(line))) return
        const code = line.replace(/<span data-price="[a-z0-9_]+">£[\d.]+<\/span>/g, '')
        if (/£\s?[1-9]/.test(code)) found.push(`${file}:${i + 1}  ${code.trim().slice(0, 110)}`)
      })
    }
    expect(found, 'Typed-in prices found. Read them from the shared price list instead:\n' + found.join('\n')).toEqual([])
  })

  it('shows the same numbers as the shared defaults on the website until the live list loads', () => {
    const wrong: string[] = []
    for (const root of ['public/home', 'public/join']) for (const file of files(root)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/<span data-price="([a-z0-9_]+)">(£[\d.]+)<\/span>/g)) {
        const want = WEBSITE_DEFAULTS[m[1]!]
        if (want === undefined) wrong.push(`${file}: unknown price key "${m[1]}"`)
        else if (pounds(want) !== m[2]) wrong.push(`${file}: "${m[1]}" shows ${m[2]} but the price list says ${pounds(want)}`)
      }
    }
    expect(wrong).toEqual([])
  })
})
