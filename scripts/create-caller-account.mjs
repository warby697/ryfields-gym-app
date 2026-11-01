// Creates (or updates) the login for the person who phones leads.
// The "sales" role sees the Leads page and nothing else: no members, payments
// or reports. The account has no password: they set their own by choosing
// "Forgot password?" on the sign-in page, the same way staff accounts are made.
//
//   CALLER_EMAIL=name@example.com CALLER_NAME="First Last" node scripts/create-caller-account.mjs
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { readFileSync } from 'node:fs'

const email = String(process.env.CALLER_EMAIL || '').trim().toLowerCase(), name = String(process.env.CALLER_NAME || '').trim()
if (!email || !name) { console.error('Set CALLER_EMAIL and CALLER_NAME.'); process.exit(1) }
let credential = applicationDefault()
if (process.env.GOOGLE_APPLICATION_CREDENTIALS) credential = cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8')))
if (!getApps().length) initializeApp({ credential })
const auth = getAuth()
let user
try {
  user = await auth.getUserByEmail(email)
  const role = user.customClaims?.role
  if (role && role !== 'sales') throw new Error(`${email} already has the "${role}" role. Refusing to change it.`)
  await auth.updateUser(user.uid, { displayName: name, disabled: false })
} catch (error) {
  if (error?.code !== 'auth/user-not-found') throw error
  user = await auth.createUser({ email, displayName: name, emailVerified: true })
}
await auth.setCustomUserClaims(user.uid, { role: 'sales' })
await auth.revokeRefreshTokens(user.uid)
console.log(`Caller account ready: ${email}. Tell them to open the app and choose "Forgot password?" to set a password.`)
