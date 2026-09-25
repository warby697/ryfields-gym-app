import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { z } from 'zod'

// Blog articles for the member app. Served through here rather than read straight
// from the database, so no new database rules have to be published by hand.
//
// An article is a document in `articles`, keyed by its web address slug, holding
// its text as a list of blocks: h2 and h3 headings and plain paragraphs. Blocks
// rather than stored HTML, so nothing written into an article can run as code.
type Block = { t: 'h2' | 'h3' | 'p'; text: string }
const KINDS = new Set(['h2', 'h3', 'p'])
const millis = (value: unknown) => (value as { toMillis?(): number } | undefined)?.toMillis?.() ?? null

export const listArticles = onCall({ enforceAppCheck: true }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in is required.')
  const snap = await getFirestore().collection('articles').where('published', '==', true).get()
  const articles = snap.docs.map(doc => ({
    slug: doc.id,
    title: String(doc.get('title') || ''),
    summary: String(doc.get('summary') || ''),
    imageUrl: String(doc.get('imageUrl') || ''),
    publishedAt: millis(doc.get('publishedAt')),
  })).sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0))
  return { articles }
})

const REVISIT_GAP_MS = 30 * 60_000
async function recordView(slug: string, auth: { uid: string; token: Record<string, unknown> }) {
  const db = getFirestore()
  const memberId = String(auth.token.memberId || '')
  const viewRef = db.collection('articleViews').doc(`${slug}__${auth.uid}`)
  const articleRef = db.collection('articles').doc(slug)
  const memberRef = memberId ? db.collection('members').doc(memberId) : null
  await db.runTransaction(async tx => {
    const [view, member] = await Promise.all([tx.get(viewRef), memberRef ? tx.get(memberRef) : Promise.resolve(null)])
    const last = view.get('lastViewedAt')?.toMillis?.() || 0
    if (view.exists && Date.now() - last < REVISIT_GAP_MS) return
    tx.set(viewRef, {
      articleSlug: slug, uid: auth.uid, memberId: memberId || null,
      memberName: member?.exists ? `${member.get('firstName') || ''} ${member.get('lastName') || ''}`.trim() : null,
      memberNumber: member?.exists ? member.get('memberNumber') || null : null,
      role: String(auth.token.role || ''),
      ...(view.exists ? {} : { firstViewedAt: FieldValue.serverTimestamp() }),
      lastViewedAt: FieldValue.serverTimestamp(),
      viewCount: FieldValue.increment(1),
    }, { merge: true })
    tx.set(articleRef, { viewTotal: FieldValue.increment(1), ...(view.exists ? {} : { readerCount: FieldValue.increment(1) }) }, { merge: true })
  })
}

const getSchema = z.object({ slug: z.string().trim().min(1).max(120) })
export const getArticle = onCall({ enforceAppCheck: true }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in is required.')
  const parsed = getSchema.safeParse(request.data)
  if (!parsed.success) throw new HttpsError('invalid-argument', 'That article address is not valid.')
  const doc = await getFirestore().collection('articles').doc(parsed.data.slug).get()
  if (!doc.exists || doc.get('published') !== true) throw new HttpsError('not-found', 'That article is not available.')
  const blocks = ((doc.get('blocks') || []) as Block[])
    .filter(block => block && KINDS.has(block.t))
    .map(block => ({ t: block.t, text: String(block.text || '') }))
  // Tracking must never stand between a member and the article.
  try { await recordView(doc.id, request.auth as { uid: string; token: Record<string, unknown> }) } catch (error) { console.error('article view not recorded', error) }
  return {
    slug: doc.id,
    title: String(doc.get('title') || ''),
    summary: String(doc.get('summary') || ''),
    imageUrl: String(doc.get('imageUrl') || ''),
    author: String(doc.get('author') || ''),
    publishedAt: millis(doc.get('publishedAt')),
    blocks,
  }
})
