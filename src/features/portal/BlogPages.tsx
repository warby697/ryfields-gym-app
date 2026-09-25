import { ArrowLeft, Newspaper } from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, useParams } from 'react-router-dom'
import { firebaseConfigured, functions } from '../../lib/firebase'
import { httpsCallable } from '../../lib/netlifyFunctions'

type Summary = { slug: string; title: string; summary: string; imageUrl: string; publishedAt: number | null }
type Block = { t: 'h2' | 'h3' | 'p'; text: string }
type Article = Summary & { author?: string; blocks: Block[] }

const demo: Article = {
  slug: 'demo', title: 'Welcome to the Ryfields blog', summary: 'News, advice and honest talk from the gym.',
  imageUrl: '/blog-images/glp1-banner.webp', publishedAt: Date.now(), author: 'Paul', blocks: [{ t: 'p', text: 'Articles from the team will appear here.' }],
}
const when = (ms: number | null) => ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

export function BlogList() {
  const [items, setItems] = useState<Summary[] | null>(firebaseConfigured ? null : [demo])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!firebaseConfigured) return
    let live = true
    httpsCallable<Record<string, never>, { articles: Summary[] }>(functions, 'listArticles')({})
      .then(result => { if (live) setItems(result.data.articles) })
      .catch(() => { if (live) { setError('We couldn’t load the blog just now. Please try again shortly.'); setItems([]) } })
    return () => { live = false }
  }, [])
  return <div className="blog">
    <header className="blog-head"><p className="eyebrow">From the gym</p><h1>Blog</h1><p>Advice, news and honest conversations from the Ryfields team.</p></header>
    {error && <p className="form-error">{error}</p>}
    {items === null ? <p className="muted">Loading…</p>
      : items.length ? <>
      <NavLink className="blog-feature" to={`/blog/${items[0].slug}`}>
        {items[0].imageUrl ? <img src={items[0].imageUrl} alt={items[0].title} /> : <div className="blog-card-noimg"><Newspaper /></div>}
        <div><small>Latest · {when(items[0].publishedAt)}</small><strong>{items[0].title}</strong>{items[0].summary && <p>{items[0].summary}</p>}<em>Read the article →</em></div>
      </NavLink>
      {items.length > 1 && <div className="blog-list">{items.slice(1).map(item => <NavLink className="blog-card" to={`/blog/${item.slug}`} key={item.slug}>
        {item.imageUrl ? <img src={item.imageUrl} alt="" /> : <div className="blog-card-noimg"><Newspaper /></div>}
        <div><small>{when(item.publishedAt)}</small><strong>{item.title}</strong>{item.summary && <p>{item.summary}</p>}<em>Read the article →</em></div>
      </NavLink>)}</div>}
      </>
      : !error && <p className="muted">No articles yet. Check back soon.</p>}
  </div>
}

export function BlogArticle() {
  const { slug = '' } = useParams()
  const [article, setArticle] = useState<Article | null>(firebaseConfigured ? null : demo)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!firebaseConfigured) return
    let live = true
    setArticle(null); setError('')
    httpsCallable<{ slug: string }, Article>(functions, 'getArticle')({ slug })
      .then(result => { if (live) setArticle(result.data) })
      .catch(() => { if (live) setError('We couldn’t find that article. It may have been taken down.') })
    return () => { live = false }
  }, [slug])
  useEffect(() => { window.scrollTo({ top: 0 }) }, [slug])
  return <article className="blog blog-article">
    <NavLink className="back-button" to="/blog"><ArrowLeft /> All articles</NavLink>
    {error ? <p className="form-error">{error}</p> : !article ? <p className="muted">Loading…</p> : <>
      {article.imageUrl && <img className="blog-hero" src={article.imageUrl} alt={article.title} />}
      <header><small>{[when(article.publishedAt), article.author].filter(Boolean).join(' · ')}</small><h1>{article.title}</h1></header>
      <div className="blog-body">{article.blocks.map((block, i) => block.t === 'h2' ? <h2 key={i}>{block.text}</h2>
        : block.t === 'h3' ? <h3 key={i}>{block.text}</h3> : <p key={i}>{block.text}</p>)}</div>
      <NavLink className="secondary blog-back" to="/blog">Back to all articles</NavLink>
    </>}
  </article>
}
