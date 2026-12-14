import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore'
import { it, expect } from 'vitest'
import { eventId } from '../src/demo'

it('limits public reads, isolates duties and prevents official client writes', async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe('127.0.0.1:18588')
  const env = await initializeTestEnvironment({
    projectId: 'demo-crinkly-test',
    firestore: { host: '127.0.0.1', port: 18588 },
  })
  try {
    const guest = env.unauthenticatedContext().firestore()
    const role = (name: string) =>
      env.authenticatedContext('demo-' + name).firestore()
    const player = role('player'),
      staff = role('staff'),
      organiser = role('organiser')
    const path = 'events/race/applications/demo-player'
    const data = {
      available: ['Q2'],
      preferred: 'Q2',
      friday: true,
      receivedAt: serverTimestamp(),
    }
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'registrationWindows/race'), {
        open: true,
        priorityOpen: Timestamp.fromMillis(0),
        priorityClose: Timestamp.fromMillis(1),
        publicOpen: Timestamp.fromMillis(2),
        close: Timestamp.fromMillis(4102444800000),
      })
      await setDoc(doc(db, 'events/race/members/demo-player'), {
        role: 'player',
        priorOverflow: false,
      })
    })
    await assertFails(setDoc(doc(staff, path), data))
    for (const invalid of [
      { available: [] },
      { available: ['Q2', 'Q2'] },
      { available: ['Q9'] },
      { preferred: 'Q3' },
      { friday: false },
      { receivedAt: Timestamp.fromMillis(100) },
      { role: 'staff' },
      { priority: true },
    ]) {
      await assertFails(setDoc(doc(player, path), { ...data, ...invalid }))
    }
    const results = await Promise.allSettled(
      [player, role('player')].map((p) => setDoc(doc(p, path), data)),
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await getDoc(doc(player, path))).data()?.available).toEqual(['Q2'])
    await assertFails(deleteDoc(doc(player, path)))
    const board = 'publicCompetitions/' + eventId
    const base = 'events/' + eventId
    const read = (client: typeof guest, path: string) =>
      getDoc(doc(client, path))
    expect((await assertSucceeds(read(guest, board))).exists()).toBe(true)
    await assertFails(getDocs(collection(guest, 'publicCompetitions')))
    await assertFails(read(guest, base + '/views/staff'))
    await assertSucceeds(read(player, base + '/entries/demo-player'))
    await assertFails(read(player, base + '/entries/other'))
    await assertFails(read(staff, 'events/another/views/staff'))
    await assertFails(read(staff, base + '/views/organiser'))
    await assertSucceeds(read(staff, base + '/views/staff'))
    await assertSucceeds(read(organiser, base + '/views/organiser'))
    for (const client of [guest, player, staff, organiser]) {
      await assertFails(
        setDoc(doc(client, base + '/members/demo-player'), {
          role: 'organiser',
        }),
      )
      await assertFails(setDoc(doc(client, board), { published: true }))
      await assertFails(deleteDoc(doc(client, board)))
      await assertFails(read(client, 'confidentialRatings/any'))
    }
  } finally {
    await env.cleanup()
  }
}, 20000)
