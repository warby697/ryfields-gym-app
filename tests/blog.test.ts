import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// The blog reaches members through the api function rather than straight from
// the database, so every piece has to be wired in or members get nothing.
const api=readFileSync('netlify/functions/api.ts','utf8')
const index=readFileSync('functions/src/index.ts','utf8')
const portal=readFileSync('src/features/portal/MemberPortal.tsx','utf8')
const pages=readFileSync('src/features/portal/BlogPages.tsx','utf8')
const staff=readFileSync('src/features/classes/ClassesPage.tsx','utf8')

describe('blog',()=>{
  it('is reachable through the api',()=>{
    expect(api).toContain("'listArticles'")
    expect(api).toContain("'getArticle'")
    expect(index).toContain("from './callable/articles.js'")
  })
  it('keeps both pages (menu button hidden on purpose, Dec 2026)',()=>{
    expect(portal).not.toContain("[Newspaper,'Blog','/blog']")
    expect(portal).toContain('<Route path="/blog" element={<BlogList/>}/>')
    expect(portal).toContain('<Route path="/blog/:slug" element={<BlogArticle/>}/>')
  })
  it('opens banner links to app pages without reloading the app',()=>{
    expect(portal).toContain("if(ev.linkUrl.startsWith('/'))navigate(ev.linkUrl)")
  })
  it('never renders article text as html',()=>{
    expect(pages).not.toContain('dangerouslySetInnerHTML')
  })
  it('lets staff point a banner at an article',()=>{
    expect(staff).toContain("'listArticles'")
    expect(staff).toContain('Or link to a blog article')
  })
})

const articles=readFileSync('functions/src/callable/articles.ts','utf8')
describe('article views',()=>{
  it('records who read it, first and last time, and how often',()=>{
    expect(articles).toContain("collection('articleViews')")
    expect(articles).toContain('firstViewedAt')
    expect(articles).toContain('viewCount: FieldValue.increment(1)')
  })
  it('does not count a refresh as a return visit',()=>{
    expect(articles).toContain('Date.now() - last < REVISIT_GAP_MS')
  })
  it('never blocks the article if tracking fails',()=>{
    expect(articles).toMatch(/try \{ await recordView\([^)]*\) \} catch/)
  })
})
