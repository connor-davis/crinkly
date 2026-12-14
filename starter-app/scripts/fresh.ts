import { getFirestore } from 'firebase-admin/firestore'
import { initializeApp } from 'firebase-admin/app'
import { randomBytes, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18587')
const db = getFirestore(initializeApp({ projectId: 'demo-crinkly' }))
const code = randomBytes(18).toString('base64url')
const batch = db.batch()
batch.create(db.doc('internal/setup'), {
  digest: createHash('sha256').update(code).digest('hex'),
})
batch.create(db.doc('publicCompetitions/installation'), {
  ready: false,
  published: true,
  demo: false,
})
batch.create(db.doc('publicCompetitions/winter-cup'), {
  published: true,
  matches: [],
})
await batch.commit()
console.log('Local first organiser setup code', code)
await db.terminate()
