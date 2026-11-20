import { useEffect, useRef, useState } from 'react'

// A date of birth you type the way you say it: 08/02/2014. Slashes go in as you
// type, so on a phone or iPad you just tap and press the numbers. The value it
// hands back is the usual yyyy-mm-dd, or empty while the date is unfinished.
export function parseTypedDate(text: string) {
  const parts = text.trim().match(/^(\d{1,2})\s*[/\-. ]\s*(\d{1,2})\s*[/\-. ]\s*(\d{4})$/) || text.trim().match(/^(\d{2})(\d{2})(\d{4})$/)
  if (!parts) return ''
  const day = Number(parts[1]), month = Number(parts[2]), year = Number(parts[3])
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900) return ''
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const check = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(check.getTime()) || check.getUTCDate() !== day || check.getUTCMonth() + 1 !== month) return ''
  if (check.getTime() > Date.now()) return ''
  return iso
}

const typedFrom = (iso: string) => { const p = iso.split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : '' }

// Adds the slashes while typing: 08022014 becomes 08/02/2014.
function withSlashes(raw: string) {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
}

export function TypedDateInput({ value, onChange, required = true }: { value: string; onChange(iso: string): void; required?: boolean }) {
  const [typed, setTyped] = useState(value ? typedFrom(value) : '')
  const input = useRef<HTMLInputElement>(null)
  const unfinished = typed.length > 0 && !parseTypedDate(typed)
  // The browser's own "fill this in" check then stops a half-typed date being submitted.
  useEffect(() => { input.current?.setCustomValidity(unfinished ? 'Type the date as dd/mm/yyyy, for example 08/02/2014' : '') }, [unfinished])
  return <>
    <input ref={input} type="text" inputMode="numeric" autoComplete="bday" placeholder="dd/mm/yyyy" maxLength={10} required={required} value={typed}
      onChange={event => { const next = withSlashes(event.target.value); setTyped(next); onChange(parseTypedDate(next)) }} />
    {unfinished && typed.length >= 10 ? <small className="field-hint">That date does not look right. Type it as dd/mm/yyyy.</small> : null}
  </>
}
