import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { demoBoard, eventId, roles } from '../src/demo'
import assert from 'node:assert/strict'
import { calendar } from '../src/domain/calendar'
import { Timestamp } from 'firebase-admin/firestore'

const test = process.argv.includes('--test')
assert.equal(
  process.env.FIRESTORE_EMULATOR_HOST,
  test ? '127.0.0.1:18588' : '127.0.0.1:18587',
)
assert.equal(
  process.env.FIREBASE_AUTH_EMULATOR_HOST,
  test ? '127.0.0.1:19098' : '127.0.0.1:19097',
)
const app = initializeApp({
  projectId: test ? 'demo-crinkly-test' : 'demo-crinkly',
})
const db = getFirestore(app)
const auth = getAuth(app)
for (const role of roles) {
  const uid = 'demo-' + role
  try {
    await auth.createUser({
      uid,
      email: role + '@example.test',
      emailVerified: true,
      displayName: role[0].toUpperCase() + role.slice(1) + ' Demo',
      password: 'demo-pool-2027',
    })
  } catch (err) {
    if ((err as { code: string }).code !== 'auth/uid-already-exists') throw err
  }
  const base = 'events/' + eventId
  await auth.updateUser(uid, { emailVerified: true })
  const grant = db.doc(base + '/members/' + uid)
  if (!(await grant.get()).exists)
    await grant.create({ role, email: role + '@example.test' })
  const path = role === 'player' ? '/entries/' + uid : '/views/' + role
  const info = {
    player: 'Thabo M. · QF1 · Check in by 17:00 on Friday',
    staff:
      'Table 1 · Friday check-in opens before 17:00. Confirm all eight players.',
    organiser: '16 confirmed entrants · 4 waiting · 8 qualifiers complete',
  }
  if (!(await db.doc(base + path).get()).exists)
    await db.doc(base + path).create({ summary: info[role] })
}
const install = db.doc('publicCompetitions/installation')
if (!(await install.get()).exists)
  await install.create({ published: true, ready: true, demo: true })
const { blank, project } = await import('./competition')
const org = db.doc('events/' + eventId + '/views/organiser')
if (!(await org.get()).get('desk'))
  await org.update({
    desk: {
      ...project(blank(), 'organiser', 'demo-organiser'),
      members: roles.map((role) => ({
        id: 'demo-' + role,
        email: role + '@example.test',
        role,
      })),
    },
  })
const ref = db.doc('publicCompetitions/' + eventId)
if (!(await ref.get()).exists) await ref.create(demoBoard)
// Separate practice event. Use the emulator clock and preserve an existing draw.
const window = db.doc('registrationWindows/practice')
const snap = await window.get()
if (!snap.exists) {
  const local = new Date(snap.readTime.toMillis() + 7200000)
  local.setUTCDate(local.getUTCDate() + ((8 - local.getUTCDay()) % 7 || 7))
  const c = calendar(local.toISOString().slice(0, 10))
  const batch = db.batch()
  batch.create(window, {
    monday: c.monday,
    open: true,
    priorityOpen: Timestamp.fromMillis(c.priorityOpen),
    priorityClose: Timestamp.fromMillis(c.priorityClose),
    publicOpen: Timestamp.fromMillis(c.publicOpen),
    close: Timestamp.fromMillis(c.close),
  })
  batch.create(db.doc('events/practice/members/demo-player'), {
    role: 'player',
    priorOverflow: true,
  })
  batch.create(db.doc('events/practice/members/demo-organiser'), {
    role: 'organiser',
  })
  await batch.commit()
}
console.log('Demo ready')
await db.terminate()
