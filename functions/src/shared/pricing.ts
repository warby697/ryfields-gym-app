import type { Firestore } from 'firebase-admin/firestore'

// ONE place for every price the gym charges.
//
// Membership prices live in the membershipTypes collection (edit them there).
// Everything else lives in systemConfig/prices. Anything missing falls back to
// the defaults below, which are the ONLY typed-in prices in the whole system.
// The app, the website, the emails and the payment code all read from here, so
// changing a price is one edit. tests/prices.test.ts fails if a price is typed
// in anywhere else.

export const DEFAULT_PRICES = {
  dropInMinor: 500,
  personalTrainingMinor: 3500,
  ptBlock5Minor: 15000,
  ptBlock10Minor: 28000,
  depositMinor: 500,
  plans: { gym: 3000, gym_plus: 4000, annual: 30000, gym_plus_annual: 40000, family: 2000, family_plus: 3000, teen: 1000 } as Record<string, number>,
}

export type Prices = {
  dropInMinor: number
  personalTrainingMinor: number
  ptBlock5Minor: number
  ptBlock10Minor: number
  depositMinor: number
  plans: Record<string, number>
}

export async function loadPrices(db: Firestore): Promise<Prices> {
  const [types, config, joinOffer] = await Promise.all([db.collection('membershipTypes').get(), db.collection('systemConfig').doc('prices').get(), db.collection('systemConfig').doc('joinOffer').get()])
  const plans: Record<string, number> = { ...DEFAULT_PRICES.plans }
  for (const t of types.docs) {
    const p = Number(t.get('priceMinor'))
    if (Number.isFinite(p) && p > 0) plans[t.id] = p
  }
  const pick = (field: string, fallback: number) => {
    const v = Number(config.get(field))
    return Number.isFinite(v) && v > 0 ? v : fallback
  }
  return {
    dropInMinor: pick('dropInMinor', DEFAULT_PRICES.dropInMinor),
    personalTrainingMinor: pick('personalTrainingMinor', DEFAULT_PRICES.personalTrainingMinor),
    ptBlock5Minor: pick('ptBlock5Minor', DEFAULT_PRICES.ptBlock5Minor),
    ptBlock10Minor: pick('ptBlock10Minor', DEFAULT_PRICES.ptBlock10Minor),
    // The join page's start-today payment is set with the rest of the join offer (systemConfig/joinOffer), so it is read from there.
    depositMinor: Number(joinOffer.get('depositMinor')) >= 100 ? Number(joinOffer.get('depositMinor')) : DEFAULT_PRICES.depositMinor,
    plans,
  }
}

// 3000 -> "£30", 2550 -> "£25.50"
export const pounds = (minor: number) => `£${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`

export const planPrice = (prices: Prices, id: string): number => prices.plans[id] ?? DEFAULT_PRICES.plans[id] ?? 0
