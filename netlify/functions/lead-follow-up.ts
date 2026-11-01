import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { sendEmail } from '../../functions/lib/shared/email.js'
import { runLeadFollowUps } from '../../functions/lib/shared/leadFollowUp.js'
import { twilioSender } from '../../functions/lib/shared/leadSms.js'

if (!getApps().length) {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')
  initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined)
}

// Every 10 minutes: send whichever follow-up emails are due. Does nothing until
// the switch on the Leads page is turned on.
export const config = { schedule: '*/10 * * * *' }

export default async () => {
  const apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM
  if (!apiKey || !from) { console.error('Lead follow-up: email is not configured'); return }
  const baseUrl = process.env.APP_BASE_URL || 'https://app.ryfieldsgym.com'
  // Texts only go out once all three Twilio settings exist; until then it is email only.
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim(), token = process.env.TWILIO_AUTH_TOKEN?.trim(), sender = process.env.TWILIO_FROM?.trim()
  const result = await runLeadFollowUps(getFirestore(), {
    now: Date.now(), baseUrl,
    send: async message => { await sendEmail({ ...message, from, apiKey }) },
    sendSms: sid && token && sender ? twilioSender({ accountSid: sid, authToken: token, from: sender }) : undefined,
  })
  if (result.sent || result.skipped || result.failed) console.log('Lead follow-up', result)
}
