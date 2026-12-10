import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

// First time in the app. Every member has a login made for them, but most have not
// chosen a password yet. When the sign-in screen sees such an email it says so, and
// this lets them choose one on the spot. (Paul's call, 10 Dec 2026: no extra check.)

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID, clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL, privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

async function findFirstTimer(email: string) {
  const user = await getAuth().getUserByEmail(email).catch(() => null)
  if (!user) return { state: 'unknown' as const }
  if (user.providerData.some(p => p.providerId === 'password')) return { state: 'has_password' as const }
  const claims = user.customClaims || {}
  if (claims.role !== 'member' || !claims.memberId) return { state: 'has_password' as const } // staff and anything odd: the normal route
  const member = await getFirestore().collection('members').doc(String(claims.memberId)).get()
  if (!member.exists) return { state: 'unknown' as const }
  return { state: 'first_time' as const, user, member }
}

export default async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  try {
    const body = await req.json() as { email?: string; password?: string }
    const email = String(body.email || '').trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) return json({ state: 'unknown' })
    const found = await findFirstTimer(email)
    if (found.state !== 'first_time') return json({ state: found.state })

    // Just asking: what should the sign-in screen do?
    if (body.password === undefined) return json({ state: 'first_time', firstName: String(found.member.get('firstName') || '') })

    // Choosing a password.
    const password = String(body.password)
    if (password.length < 8) return json({ error: 'Please choose a password of at least 8 characters.' }, 400)
    await getAuth().updateUser(found.user.uid, { password })
    return json({ ok: true })
  } catch (error) {
    console.error('first-login failed', error)
    return json({ error: 'Something went wrong. Please try Forgot password, or ask at the desk.' }, 500)
  }
}

export const config = { rateLimit: { windowLimit: 20, windowSize: 300, aggregateBy: ['ip'] } }
