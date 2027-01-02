import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SITE } from '@/mcp/view/contract'

/** The project's name stands in five files. If they disagree, a deploy or a link goes to somebody else's project. */
describe('the deploy settings', () => {
  const read = (file: string) => readFileSync(file, 'utf8')
  const project: string = JSON.parse(read('.firebaserc')).projects.default
  const [{ backendId }] = JSON.parse(read('firebase.json')).apphosting as [{ backendId: string }]
  const guides = ['README.md', '.github/workflows/firebase-hosting-merge.yml']

  it('lead to one address', () => {
    expect(SITE).toBe(`https://${backendId}--${project}.us-central1.hosted.app`)
    const addresses = guides.flatMap((file) => read(file).match(/https:\/\/[\w-]+\.[\w-]+\.hosted\.app/g) ?? [])
    expect([...new Set(addresses)]).toEqual([SITE])
  })

  it.each(guides)('name one project and one backend in %s', (file) => {
    const named = (option: RegExp) => [...new Set([...read(file).matchAll(option)].map(([, name]) => name))]
    expect(named(/--project (\S+)/g)).toEqual([project])
    expect(named(/--only apphosting:(\S+)/g)).toEqual([backendId])
  })

  it('lock the MCP server, and never open it for everyone', () => {
    const settings = read('apphosting.yaml')
    expect(settings).toMatch(/variable: MCP_SIGNING_SECRET\n\s+secret: \S+/)
    expect(settings).not.toContain('MCP_OPEN')
    const web = JSON.parse(/variable: FIREBASE_WEB_CONFIG\n\s+value: '(.+)'/.exec(settings)![1])
    expect(web).toEqual({ apiKey: expect.any(String), authDomain: `${project}.firebaseapp.com`, projectId: project, appId: expect.any(String) })
    expect(read('firestore.rules')).toMatch(/allow read, write: if false/)
  })

  it('name the project in the notes for coding agents', () => {
    expect(read('CLAUDE.md')).toContain(`backend \`${backendId}\` in the project \`${project}\``)
  })

  it('ask for the same secret in the workflow and in the README', () => {
    const [, secret] = /secrets\.(\w+)/.exec(read(guides[1]))!
    expect(read('README.md')).toContain(`\`${secret}\``)
  })
})
