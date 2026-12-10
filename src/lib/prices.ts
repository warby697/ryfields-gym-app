import { useEffect, useState } from 'react'
import { DEFAULT_PRICES, pounds, type Prices } from '../../functions/src/shared/pricing'

// Every price in the app comes from here. The list is read from the server (which reads
// the membership types and systemConfig/prices), so changing a price in one place changes
// it everywhere. The defaults only show for the instant before the list arrives.
let cache: Prices | null = null
let pending: Promise<Prices> | null = null
const listeners = new Set<(p: Prices) => void>()

export function loadPrices(): Promise<Prices> {
  if (cache) return Promise.resolve(cache)
  pending ??= fetch('/.netlify/functions/join-api?action=prices')
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('prices'))))
    .then((p: Prices) => { cache = p; listeners.forEach(l => l(p)); return p })
    .catch(() => { pending = null; return DEFAULT_PRICES as Prices })
  return pending
}

export function usePrices() {
  const [prices, setPrices] = useState<Prices>(cache ?? (DEFAULT_PRICES as Prices))
  useEffect(() => { listeners.add(setPrices); void loadPrices().then(setPrices); return () => { listeners.delete(setPrices) } }, [])
  const plan = (id: string) => prices.plans[id] ?? DEFAULT_PRICES.plans[id] ?? 0
  return { prices, plan, planText: (id: string) => pounds(plan(id)), text: (minor: number) => pounds(minor), dropIn: pounds(prices.dropInMinor) }
}
