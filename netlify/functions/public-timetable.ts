// A public, no-login class timetable, so ryfieldsgym.com can show what's on
// instead of Bookwhen. Rendered on the server because security rules only let
// signed-in people read classSessions - a browser on the website cannot.
//
// Reachable at /timetable (see netlify.toml). Safe to link to, or to embed in an
// iframe on the WordPress site: frame-ancestors allows the gym's own domains.
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { loadPrices } from '../../functions/lib/shared/pricing.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]!))
const DAYS = 31

export default async (req: Request) => {
  const base = (process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com').replace(/\/$/, '')
  const embedded = new URL(req.url).searchParams.get('embed') === '1'
  const db = getFirestore()
  const now = new Date()
  const horizon = Timestamp.fromMillis(now.getTime() + DAYS * 86_400_000)
  // Single-field range query: this project cannot deploy composite indexes.
  const snapshot = await db.collection('classSessions')
    .where('startsAt', '>=', Timestamp.fromDate(now)).where('startsAt', '<=', horizon).get()

  const sessions = snapshot.docs
    .filter(d => ['scheduled', 'cancelled'].includes(String(d.get('status') || '')))
    .map(d => {
      const startsAt = d.get('startsAt')?.toDate?.() as Date
      const capacity = Number(d.get('capacity') || 0), booked = Number(d.get('bookedCount') || 0)
      return { id: d.id, startsAt, name: String(d.get('nameSnapshot') || 'Class'),
        location: String(d.get('locationSnapshot') || 'Ryfields Gym'),
        instructor: String((d.get('instructorNames') || [])[0] || ''),
        spaces: capacity ? Math.max(0, capacity - booked) : null,
        cancelled: String(d.get('status') || '') === 'cancelled',
        eventId: String(d.get('eventId') || ''),
        ticketPrice: Number(d.get('eventTicketPriceMinor') || 0),
        ticketed: d.get('creditExempt') === true }
    })
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())

  // ?format=json feeds the website's classes page (/home/classes/): the same month of
  // classes, plus the weekly classes with their descriptions.
  if (new URL(req.url).searchParams.get('format') === 'json') {
    const templates = await db.collection('classTemplates').where('active', '==', true).get()
    const weekly = templates.docs.map(t => ({
      name: String(t.get('name') || ''), description: String(t.get('description') || ''),
      day: Number(t.get('dayOfWeek')), time: String(t.get('startTime') || ''), minutes: Number(t.get('durationMinutes') || 0),
      location: String(t.get('location') || 'Ryfields Gym'), instructor: String((t.get('instructorNames') || [])[0] || ''),
    })).sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7) || a.time.localeCompare(b.time))
    const bookBase = base
    return new Response(JSON.stringify({
      weekly,
      dropInMinor: (await loadPrices(db)).dropInMinor,
      sessions: sessions.map(s => ({
        id: s.id, at: s.startsAt.getTime(), name: s.name, location: s.location, instructor: s.instructor, spaces: s.spaces, cancelled: s.cancelled, ticketed: s.ticketed,
        // Members book with credits in the app; everyone else can pay £5 on the page.
        member: s.cancelled ? null : `${bookBase}/classes?session=${encodeURIComponent(s.id)}`,
        book: s.cancelled ? null : s.ticketed && s.eventId ? `${bookBase}/?event=${encodeURIComponent(s.eventId)}` : `${bookBase}/classes?session=${encodeURIComponent(s.id)}`,
      })),
    }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } })
  }

  const dayLabel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' })
  const timeLabel = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
  const groups: { label: string; items: typeof sessions }[] = []
  for (const item of sessions) {
    const label = dayLabel.format(item.startsAt)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(item); else groups.push({ label, items: [item] })
  }

  const rows = groups.map(group => `<section class="day"><h2>${esc(group.label)}</h2>${group.items.map(item => `
    <article class="cls${item.cancelled ? ' off' : ''}${item.ticketed && !item.cancelled ? ' event' : ''}">
      <span class="time">${esc(timeLabel.format(item.startsAt))}</span>
      <span class="what"><strong>${esc(item.name)}${item.ticketed && !item.cancelled ? '<span class="tag">Special event</span>' : ''}</strong><small>${esc(item.location)}${item.instructor ? ` &middot; ${esc(item.instructor)}` : ''}</small></span>
      <span class="spaces${item.cancelled ? ' off' : item.spaces === 0 ? ' full' : ''}">${item.cancelled ? 'Cancelled' : item.ticketed ? 'Ticketed' : item.spaces === null ? '' : item.spaces === 0 ? 'Full' : `${item.spaces} ${item.spaces === 1 ? 'space' : 'spaces'}`}</span>
      ${item.cancelled ? '<span class="book off">Not running</span>' : `<a class="book${item.spaces === 0 ? ' waitlist' : ''}${item.ticketed ? ' tickets' : ''}" href="${esc(base)}${item.ticketed && item.eventId ? `/?event=${encodeURIComponent(item.eventId)}` : `/classes?session=${encodeURIComponent(item.id)}`}"${embedded ? ' target="_blank" rel="noopener"' : ''}>${item.spaces === 0 ? 'Join waitlist' : item.ticketed ? 'Get tickets' : 'Book'}</a>`}
    </article>`).join('')}</section>`).join('')

  const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Class timetable &middot; Ryfields Gym</title>
<style>
  :root{--ink:#14301f;--deep:#193026;--lime:#b8dc4d;--cream:#f7f5ef;--rule:#e0dccf;--muted:#5c6a58}
  *{box-sizing:border-box}
  body{margin:0;background:${embedded ? 'transparent' : 'var(--cream)'};color:var(--ink);
       font-family:"Segoe UI",system-ui,-apple-system,Helvetica,Arial,sans-serif;line-height:1.5}
  .wrap{max-width:720px;margin:0 auto;padding:${embedded ? '8px' : '28px 18px 40px'}}
  h1{font-size:26px;margin:0 0 4px}
  .intro{margin:0 0 22px;color:var(--muted);font-size:15px}
  .day h2{font-size:14px;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);
          margin:26px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--rule)}
  .cls{display:grid;grid-template-columns:64px 1fr auto auto;gap:12px;align-items:center;padding:11px 0}
  .cls+.cls{border-top:1px solid var(--rule)}
  .time{font-weight:700;font-variant-numeric:tabular-nums}
  .what{display:flex;flex-direction:column}
  .what small{color:var(--muted);font-size:13px}
  .spaces{font-size:13px;color:var(--muted);white-space:nowrap}
  .spaces.full{color:#9b2c22;font-weight:600}
  .cls.event{background:linear-gradient(90deg,rgba(184,220,77,.20),rgba(184,220,77,.05));
    border-left:4px solid var(--lime);padding-left:12px;border-radius:10px;margin:6px 0}
  .cls.event+.cls{border-top:0}
  .cls.event .what strong{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .tag{font-size:11px;letter-spacing:.07em;text-transform:uppercase;font-weight:700;
    background:var(--deep);color:var(--lime);padding:3px 8px;border-radius:999px}
  .book.tickets{background:#8a2f16}
  .book.tickets:hover,.book.tickets:focus-visible{background:#6f2411}
  .cls.off .time,.cls.off .what strong{text-decoration:line-through}
  .cls.off{opacity:.55}
  .spaces.off{color:#9b2c22;font-weight:600;text-decoration:none}
  .book.off{background:transparent;color:var(--muted);border:1.5px dashed var(--rule);cursor:default}
  .cta{display:block;margin:30px 0 0;padding:16px 18px;background:var(--deep);color:var(--cream);
       border-radius:14px;text-decoration:none}
  .cta strong{display:block;font-size:17px;color:var(--lime)}
  .cta span{font-size:14px;opacity:.9}
  .book{display:inline-block;padding:8px 14px;border-radius:999px;background:var(--deep);color:var(--cream);
        text-decoration:none;font-size:14px;font-weight:600;white-space:nowrap}
  .book:hover,.book:focus-visible{background:#0f2419}
  .book.waitlist{background:transparent;color:var(--deep);border:1.5px solid var(--rule)}
  .book:focus-visible{outline:3px solid var(--lime);outline-offset:2px}
  .empty{padding:28px;text-align:center;color:var(--muted)}
  @media (max-width:420px){.cls{grid-template-columns:56px 1fr auto;gap:8px 10px}.spaces{grid-column:2;font-size:12px}.book{grid-column:3;grid-row:1/3}}
</style></head><body><div class="wrap">
${embedded ? '' : '<h1>What&rsquo;s on at Ryfields</h1><p class="intro">Everything on over the next month. Tap Book on any class to book your place in the Ryfields Gym app.</p>'}
${rows || '<p class="empty">No classes scheduled just now. Check back soon.</p>'}
<a class="cta" href="${esc(base)}"${embedded ? ' target="_blank" rel="noopener"' : ''}><strong>Book a class</strong><span>Open the Ryfields Gym app to book, cancel and check in from your phone.</span></a>
</div>${embedded ? `<script>
(function(){
  function report(){
    var h = document.documentElement.scrollHeight;
    parent.postMessage({ ryfieldsTimetableHeight: h }, '*');
  }
  window.addEventListener('load', report);
  window.addEventListener('resize', report);
  setTimeout(report, 60);
})();
</` + `script>` : ''}</body></html>`

  return new Response(html, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    // Short cache: the timetable changes when people book.
    'Cache-Control': 'public, max-age=300',
    'Content-Security-Policy': 'frame-ancestors *',
    'X-Content-Type-Options': 'nosniff',
  } })
}
