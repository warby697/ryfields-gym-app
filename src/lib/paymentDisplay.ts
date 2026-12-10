// How a payment record is shown to people, in one place (staff Payments page and the member's own Payments page).
export type PaymentLike = {
  chargeDate?: string; paidAt?: unknown; providerCreatedAt?: unknown; createdAt?: unknown; updatedAt?: unknown
  provider?: string; method?: string; purpose?: string; providerPaymentId?: string; status: string
}

export const asDate = (v: unknown): Date | null => {
  if (!v) return null
  if (v instanceof Date) return v
  if (typeof v === 'object' && v !== null && 'toDate' in v) return (v as { toDate(): Date }).toDate()
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}
// The date the money moved: the Direct Debit charge date, else when it was paid, else when the provider recorded it.
export const dateOf = (p: PaymentLike): Date | null => asDate(p.chargeDate ? `${p.chargeDate}T12:00:00` : null) || asDate(p.paidAt) || asDate(p.providerCreatedAt) || asDate(p.createdAt) || asDate(p.updatedAt)
export const paymentDate = (p: PaymentLike) => {
  const d = dateOf(p)
  return d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).format(d) : '—'
}
export const typeOf = (p: PaymentLike) => {
  const k = String(p.provider || p.method || '').toLowerCase()
  return k === 'gocardless' ? 'Direct Debit' : k === 'stripe' ? 'Card' : k === 'cash' ? 'Cash' : 'Other'
}
export const purposeLabels: Record<string, string> = { membership_first_month: 'First month', join_start_fee: 'Joining payment', join_page_already_member: 'Joining payment', class_drop_in: 'Drop-in class' }
export const purposeOf = (p: PaymentLike) => {
  const k = String(p.purpose || '')
  if (purposeLabels[k]) return purposeLabels[k]
  if (k.startsWith('shop_event')) return 'Event ticket'
  if (k.startsWith('shop_')) return 'Shop'
  if (k.startsWith('family')) return 'Family add-on'
  if (typeOf(p) === 'Direct Debit' || String(p.providerPaymentId).startsWith('in_')) return 'Monthly membership'
  return ''
}


// What a member sees for the status.
export const memberStatus = (status: string) => ({
  confirmed: 'Paid', paid_out: 'Paid', submitted: 'Processing', pending_submission: 'Processing', created: 'Processing', pending_customer_approval: 'Awaiting your approval',
  failed: 'Failed', cancelled: 'Cancelled', charged_back: 'Charged back', surcharge_fee_debited: 'Failed', refunded: 'Refunded',
} as Record<string, string>)[status] || status.replace(/_/g, ' ').replace(/^w/, c => c.toUpperCase())
