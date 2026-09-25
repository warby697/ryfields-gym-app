import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'

// The staff save rejects the whole request if the screen sends a field the
// backend has not been told about. Adding the date of birth box on 5 Sep 2026
// without adding it here broke every edit to every member with a birthday on
// record, and nobody could save anything until Paul tried to rename someone.
const backend=readFileSync('functions/src/callable/members.ts','utf8')
const screen=readFileSync('src/features/members/MemberProfile.tsx','utf8')

describe('staff member save',()=>{
  it('accepts every field the member screen sends',()=>{
    const schema=backend.slice(backend.indexOf('const updateSchema'),backend.indexOf('const noteSchema'))
    const save=screen.slice(screen.indexOf('async function save('),screen.indexOf('async function save(')+500)
    const sent=[...save.matchAll(/updateMember\(member\.id,\{([^)]*)\}\)/g)].flatMap(m=>[...m[1].matchAll(/([a-zA-Z]+):/g)].map(x=>x[1]))
    expect(sent.length).toBeGreaterThan(0)
    for(const field of sent)expect(schema,`backend does not accept "${field}"`).toContain(`${field}:`)
  })
})
