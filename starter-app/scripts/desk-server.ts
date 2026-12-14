import type { Plugin } from 'vite'
import { initializeApp, getApps } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { action, deskView } from '../src/desk'
import { roles, eventId } from '../src/demo'
import {
  blank,
  apply,
  verify,
  project,
  requireState,
  type State,
} from './competition'
import { passkeys } from './passkeys'

const hash = (input: string) => createHash('sha256').update(input).digest('hex')
const command = z.strictObject({
  id: z.uuid(),
  revision: z.int().nonnegative(),
  action,
})
const base = 'events/' + eventId
export function localChecker(): Plugin {
  return {
    name: 'crinkly-emulator-only',
    apply: 'serve',
    configureServer(server) {
      if (process.env.VITEST) return
      const test = server.config.mode === 'e2e'
      const id = test ? 'demo-crinkly-test' : 'demo-crinkly'
      process.env.FIRESTORE_EMULATOR_HOST = test
        ? '127.0.0.1:18588'
        : '127.0.0.1:18587'
      process.env.FIREBASE_AUTH_EMULATOR_HOST = test
        ? '127.0.0.1:19098'
        : '127.0.0.1:19097'
      const app =
        getApps().find((a) => a.name === id) ??
        initializeApp({ projectId: id }, id)
      const db = getFirestore(app),
        auth = getAuth(app)
      const control = db.doc('internal/season'),
        install = db.doc('publicCompetitions/installation')
      const member = (uid: string) => db.doc(base + '/members/' + uid)
      const directory = db.collection(base + '/members')
      const entry = (uid: string) => db.doc(base + '/entries/' + uid)
      const view = (role: string) => db.doc(base + '/views/' + role)
      const pub = db.doc('publicCompetitions/' + eventId)
      const keys = passkeys(db, auth)
      server.middlewares.use('/local-api', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Content-Type', 'application/json')
        try {
          const origin = req.headers.origin
          requireState(
            req.method === 'POST' &&
              origin === 'http://' + req.headers.host &&
              /^http:\/\/(127\.0\.0\.1|localhost):(5173|5183)$/.test(origin) &&
              req.headers['content-type'] === 'application/json',
          )
          let raw = ''
          for await (const chunk of req) {
            raw += chunk
            requireState(raw.length < 32000)
          }
          const data = JSON.parse(raw)
          const token = req.headers.authorization?.replace(/^Bearer /, '')
          const user = token ? await auth.verifyIdToken(token, true) : undefined
          const ok = (object: unknown = { ok: true }) =>
            res.end(JSON.stringify(object))
          if (req.url?.startsWith('/key/')) {
            ok(await keys(req.url, origin, data, user))
            return
          }
          requireState(
            user && user.email_verified === true,
            'Verify your email before continuing.',
          )
          const uid = user.uid
          const profile = await auth.getUser(uid)
          requireState(profile.emailVerified && !profile.disabled)
          if (req.url === '/profile') {
            const fields = z
              .strictObject({
                name: z.string().trim().min(2).max(28),
                picture: z
                  .string()
                  .max(30000)
                  .regex(/^(data:image\/jpeg;base64,[a-zA-Z0-9+/=]+)?$/),
              })
              .parse(data)
            await member(uid).update(fields)
            ok()
            return
          }
          if (req.url === '/enrol' || req.url === '/setup') {
            const setup = req.url === '/setup'
            await db.runTransaction(async (tx) => {
              const [config, grant, state, secret] = await tx.getAll(
                install,
                member(uid),
                control,
                db.doc('internal/setup'),
              )
              const season: State = state.exists
                ? (state.data() as State)
                : blank()
              const first = config.get('ready') === false
              if (setup) {
                requireState(
                  first &&
                    secret.exists &&
                    hash(z.string().max(128).parse(data.code)) ===
                      secret.get('digest'),
                  'Check the one-time setup code.',
                )
              } else {
                requireState(
                  config.get('ready') === true,
                  'The organiser must complete setup first.',
                )
                if (grant.exists) return
              }
              const role = setup ? 'organiser' : 'player'
              const members = (await tx.get(directory)).docs
                .filter((d) => d.id !== uid)
                .map((d) => ({
                  id: d.id,
                  email: d.get('email') ?? d.id,
                  role: d.get('role'),
                }))
              members.push({ id: uid, email: profile.email!, role })
              if (setup) {
                tx.delete(secret.ref)
                tx.update(install, { ready: true })
              }
              tx.create(member(uid), { role, email: profile.email })
              tx.set(view('organiser'), {
                summary: 'Tournament management',
                desk: { ...project(season, 'organiser', uid), members },
              })
              if (!setup)
                tx.create(entry(uid), {
                  summary: 'Your tournament',
                  desk: project(season, 'player', uid),
                })
              tx.create(db.doc('operations/' + randomUUID()), {
                kind: setup ? 'setup' : 'enrol',
                uid,
                time: FieldValue.serverTimestamp(),
              })
            })
            ok()
            return
          }
          requireState(req.url === '/act')
          const cmd = command.parse(data),
            receipt = db.doc('operations/' + cmd.id)
          const fingerprint = hash(JSON.stringify([uid, cmd]))
          const version = await db.runTransaction(async (tx) => {
            const [record, grant, saved] = await tx.getAll(
              control,
              member(uid),
              receipt,
            )
            const role = z.enum(roles).parse(grant.get('role'))
            if (saved.exists) {
              requireState(saved.get('fingerprint') === fingerprint)
              return saved.get('revision') as number
            }
            const before = record.exists ? (record.data() as State) : blank()
            requireState(
              before.revision === cmd.revision,
              'The event changed. Check the latest information and try again.',
            )
            const members = (await tx.get(directory)).docs.map((d) => ({
              id: d.id,
              email: d.get('email') ?? d.id,
              role: z.enum(roles).parse(d.get('role')),
            }))
            const a = cmd.action
            const after = apply(before, uid, role, a)
            if (a.kind === 'role') {
              const target = members.find((m) => m.id === a.target)
              requireState(target && target.role !== a.role)
              target.role = a.role
              tx.update(member(a.target), { role: a.role })
              if (a.role !== 'player') tx.delete(entry(a.target))
              if (a.target === 'demo-player')
                tx.set(db.doc('events/practice/members/demo-player'), {
                  role: a.role,
                  priorOverflow: true,
                })
            }
            if (a.kind === 'start' && before.phase === 'Complete')
              tx.create(db.doc('history/' + before.monday), before)
            after.revision = before.revision + 1
            const fixture = before.fixtures[before.current]
            const context =
              a.kind === 'role'
                ? a.role + ' · ' + members.find((m) => m.id === a.target)?.email
                : fixture && before.phase === 'Playing'
                  ? fixture.id + ('side' in a ? ' · ' + fixture[a.side] : '')
                  : ''
            after.activity = [
              after.revision + ' · ' + a.kind + ' ' + context,
              ...(after.activity ?? []),
            ].slice(0, 15)
            verify(after)
            tx.set(control, after)
            tx.create(receipt, {
              uid,
              fingerprint,
              revision: after.revision,
              action: a,
              at: FieldValue.serverTimestamp(),
            })
            const summary =
              after.phase === 'Setup'
                ? 'Ready for tournament setup'
                : after.monday + ' · ' + after.phase
            for (const r of ['staff', 'organiser'] as const) {
              const desk = project(after, r, uid)
              if (r === 'organiser') desk.members = members
              tx.set(view(r), { summary, desk: deskView.parse(desk) })
            }
            for (const m of members)
              if (
                m.role === 'player' &&
                (a.kind === 'role' ||
                  before.phase !== 'Playing' ||
                  after.phase !== 'Playing')
              )
                tx.set(entry(m.id), {
                  summary,
                  desk: project(after, 'player', m.id),
                })
            if (a.kind !== 'role')
              tx.set(pub, {
                published: true,
                monday: after.monday,
                phase: after.phase,
                matches: ['Registration', 'Draw review'].includes(after.phase)
                  ? []
                  : after.fixtures,
              })
            return after.revision
          })
          const [committed, log] = await db.getAll(control, receipt)
          requireState(
            committed.exists &&
              committed.get('revision') >= version &&
              log.get('fingerprint') === fingerprint,
          )
          verify(committed.data() as State)
          ok({ revision: version })
        } catch (e) {
          res.statusCode = 400
          res.end(
            JSON.stringify({
              error:
                e instanceof Error &&
                e.constructor === Error &&
                e.message.length < 95
                  ? e.message
                  : 'Unable to confirm this action. Check your details and try again.',
            }),
          )
        }
      })
    },
  }
}
