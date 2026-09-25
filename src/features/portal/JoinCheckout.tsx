import { loadStripe, type StripeEmbeddedCheckout } from '@stripe/stripe-js'
import { useEffect, useRef, useState } from 'react'

// Paying without leaving the app.
//
// The hosted Stripe page means a hop out to the phone's browser, and from an
// installed app that browser has no idea the member is signed in. They come back
// to a sign-in box and it looks like their money has gone astray. This keeps the
// card form inside the app, so nothing ever leaves it.
//
// If no publishable key is set, the app falls back to the hosted page rather than
// leaving somebody with no way to pay at all.
const publishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
export const canPayInsideTheApp = Boolean(publishableKey)
const stripeReady = publishableKey ? loadStripe(publishableKey) : null

export function JoinCheckout({ clientSecret, onPaid, onClose }: { clientSecret: string; onPaid(): void; onClose(): void }) {
  const holder = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let live = true
    let checkout: StripeEmbeddedCheckout | null = null
    void (async () => {
      try {
        const stripe = await stripeReady
        if (!stripe || !live || !holder.current) return
        checkout = await stripe.createEmbeddedCheckoutPage({ clientSecret, onComplete: () => { if (live) onPaid() } })
        const mounted = checkout
        if (!live) { mounted.destroy(); return }
        mounted.mount(holder.current)
        setReady(true)
      } catch {
        if (live) setError('We couldn’t open the card form just now. Please try again, or give us a shout.')
      }
    })()
    return () => { live = false; checkout?.destroy() }
  }, [clientSecret, onPaid])

  return <div className="modal-backdrop">
    <section className="modal checkout-modal">
      <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
      <p className="eyebrow">Ryfields Gym</p>
      <h2>Your first month</h2>
      <p className="field-hint">Paid securely by card. Your Direct Debit takes over next month.</p>
      {error ? <p className="form-error">{error}</p> : null}
      {!ready && !error && <p className="muted">Loading the card form…</p>}
      <div ref={holder} className="checkout-holder" />
    </section>
  </div>
}
