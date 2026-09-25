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

export function JoinCheckout({ clientSecret, onPaid, onClose, onUseSecurePage }: { clientSecret: string; onPaid(): void; onClose(): void; onUseSecurePage?(): void }) {
  const holder = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [slow, setSlow] = useState(false)

  // The card form is built once per payment and left alone. It used to be rebuilt
  // whenever anything else on the screen changed, because the "paid" callback is a
  // fresh function on every render: Stripe's form was pulled down mid-payment and
  // the rebuild failed, which left the member looking at an empty box. Holding the
  // callback in a ref keeps the form up while still calling the latest one.
  const paid = useRef(onPaid)
  paid.current = onPaid

  useEffect(() => {
    let live = true
    let checkout: StripeEmbeddedCheckout | null = null
    void (async () => {
      try {
        const stripe = await stripeReady
        if (!stripe || !live || !holder.current) return
        checkout = await stripe.createEmbeddedCheckoutPage({ clientSecret, onComplete: () => paid.current() })
        const mounted = checkout
        if (!live) { mounted.destroy(); return }
        mounted.mount(holder.current)
        setReady(true)
      } catch {
        if (live) setError('We couldn’t open the card form just now.')
      }
    })()
    return () => { live = false; try { checkout?.destroy() } catch { /* already gone */ } }
  }, [clientSecret])

  // Nobody gets stranded on a blank box. If the form has not appeared in a few
  // seconds, the way out is on screen.
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 6000)
    return () => window.clearTimeout(timer)
  }, [])

  const stuck = Boolean(error) || (slow && !ready)

  return <div className="modal-backdrop">
    <section className="modal checkout-modal">
      <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
      <p className="eyebrow">Ryfields Gym</p>
      <h2>Your first month</h2>
      <p className="field-hint">Paid securely by card. Your Direct Debit takes over next month.</p>
      {error ? <p className="form-error">{error}</p> : null}
      {!ready && !error && <p className="muted">Loading the card form…</p>}
      {stuck && <p className="field-hint">
        {onUseSecurePage
          ? <>Not loading? <button className="link-button" onClick={onUseSecurePage}>Open the secure payment page instead</button>. It leaves the app for a moment, so you may need to sign in again afterwards.</>
          : <>Close this and try again, or give us a shout and we’ll take it at the gym.</>}
      </p>}
      <div ref={holder} className="checkout-holder" />
    </section>
  </div>
}
