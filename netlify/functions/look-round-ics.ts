// "Add to my calendar" after booking a look round: a calendar file for the time
// they picked. Needs nothing from the database, so it is safe to leave public.
//   /.netlify/functions/look-round-ics?at=<milliseconds>
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export default async (req: Request) => {
  const at = Number(new URL(req.url).searchParams.get('at'))
  const now = Date.now()
  if (!Number.isFinite(at) || at < now - 86400000 || at > now + 90 * 86400000) return new Response('Unknown time', { status: 400 })
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ryfields Gym//Look round//EN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:look-round-${at}@ryfieldsgym.com`,
    `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 30 * 60000)}`,
    'SUMMARY:Look round at Ryfields Gym',
    'LOCATION:Ryfields Gym\\, Ryfields Village\\, Orford\\, Warrington WA2 7GB',
    'DESCRIPTION:About 15 minutes. Come in normal clothes. Need to change it? Ring 07868 306736.',
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Look round at Ryfields Gym', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
  return new Response(body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="ryfields-look-round.ics"', 'Cache-Control': 'no-store' } })
}
