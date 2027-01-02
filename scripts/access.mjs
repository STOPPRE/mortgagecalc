/**
 * Who may use the MCP server online, and which apps they have connected. Changes count from the next request on. No deploy is needed.
 *
 *   node scripts/access.mjs list
 *   node scripts/access.mjs allow someone@gmail.com
 *   node scripts/access.mjs remove someone@gmail.com     every app they connected stops too
 *   node scripts/access.mjs disconnect <connection>      only that one
 *
 * It needs the rights of someone in the Firebase project: run `gcloud auth application-default login` once.
 */
import { readFileSync } from 'node:fs'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'

const projectId = JSON.parse(readFileSync(new URL('../.firebaserc', import.meta.url), 'utf8')).projects.default
const [command, value = ''] = process.argv.slice(2)
const db = getFirestore(initializeApp({ projectId }))
// server/access/firestore.ts uses the same names.
const people = db.collection('mcp_people')
const grants = db.collection('mcp_grants')
const day = (ms) => new Date(ms).toISOString().slice(0, 10)

function address() {
  const email = value.trim().toLowerCase()
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) throw new Error('Give one email address.')
  return email
}

const commands = {
  async list() {
    const [listed, connected, apps] = await Promise.all([people.get(), grants.get(), db.collection('mcp_apps').get()])
    const names = new Map(apps.docs.map((d) => [d.id, d.get('name')]))
    console.log(listed.empty ? 'Nobody is on the list.' : `On the list:\n${listed.docs.map((d) => `  ${d.id}`).join('\n')}`)
    const live = connected.docs.map((d) => d.data()).filter((g) => g.revokedAt === undefined && g.expiresAt > Date.now())
    console.log(live.length ? `Connected:\n${live.map((g) => `  ${g.id}  ${g.email}  ${names.get(g.appId) ?? 'unknown app'}  since ${day(g.createdAt)}, last renewed ${day(g.usedAt)}`).join('\n')}` : 'Nothing is connected.')
  },
  async allow() {
    await people.doc(address()).set({ addedAt: Timestamp.now() })
    console.log(`${address()} may connect.`)
  },
  async remove() {
    const email = address()
    await people.doc(email).delete()
    // So that an old connection doesn't come back to life if they are allowed again one day.
    const theirs = (await grants.where('email', '==', email).get()).docs.filter((d) => d.get('revokedAt') === undefined)
    await Promise.all(theirs.map((d) => d.ref.update({ revokedAt: Date.now(), reason: 'taken off the list' })))
    console.log(`${email} is off the list. Connections ended: ${theirs.length}.`)
  },
  async disconnect() {
    if (!/^[\w-]{22}$/.test(value)) throw new Error('Give a connection from `list`.')
    await grants.doc(value).update({ revokedAt: Date.now(), reason: 'disconnected by the owner' })
    console.log('Disconnected.')
  },
}

if (!Object.hasOwn(commands, command)) {
  console.error('Use: list | allow <email> | remove <email> | disconnect <connection>')
  process.exit(2)
}
await commands[command]().catch((e) => { console.error(e.message); process.exitCode = 1 })
