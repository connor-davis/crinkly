import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Refuse to run outside the local demo emulators.
const project = 'demo-crinkly-audit'
const authHost = '127.0.0.1:19097'
const firestoreHost = '127.0.0.1:18587'
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, authHost)
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, firestoreHost)
assert.equal(process.env.GCLOUD_PROJECT, project)

const signup = await fetch(
  `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`,
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true }),
  },
)
assert.equal(signup.status, 200, 'Auth emulator must issue a test identity')
const { idToken, localId } = await signup.json()
assert.ok(idToken && localId)

const root = `http://${firestoreHost}/v1/projects/${project}/databases/(default)/documents`
const key = randomUUID()
const paths = [
  `publicCompetitions/${key}`,
  `users/${localId}`,
  `competitions/${key}/payments/sample`,
  `privatePlayers/${key}`,
  `competitions/${key}/fixtures/sample`,
]

let checks = 0
for (const [actor, headers] of [
  ['guest', {}],
  ['signed-in', { Authorization: `Bearer ${idToken}` }],
]) {
  for (const path of paths) {
    const collection = path.slice(0, path.lastIndexOf('/'))
    for (const [method, target] of [
      ['GET', path],
      ['GET', collection],
      ['PATCH', path],
      ['DELETE', path],
    ]) {
      const label = `${actor} ${method} ${target}`
      const response = await fetch(`${root}/${target}`, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: method === 'PATCH'
          ? JSON.stringify({ fields: { sample: { booleanValue: true } } })
          : undefined,
      })
      assert.equal(response.status, 403, label)
      assert.equal((await response.json()).error.status, 'PERMISSION_DENIED', label)
      checks++
    }
  }
}
assert.equal(checks, 40)
console.log(`Verified ${checks} Firestore permission denials in the demo project.`)
