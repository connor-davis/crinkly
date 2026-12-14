import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server'
import type { Auth, DecodedIdToken } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { randomUUID } from 'node:crypto'
import { requireState } from './competition'
import { z } from 'zod'

export function passkeys(db: Firestore, auth: Auth) {
  const challenges = new Map<
    string,
    {
      challenge: string
      until: number
      uid?: string
      origin: string
      register: boolean
    }
  >()
  return async (
    path: string,
    origin: string,
    data: {
      id: string
      response: RegistrationResponseJSON | AuthenticationResponseJSON
    },
    user?: DecodedIdToken,
  ) => {
    const rpID = 'localhost'
    requireState(
      new URL(origin).hostname === rpID,
      'Use localhost to access passkeys.',
    )
    const register = path.startsWith('/key/add/')
    if (register)
      requireState(
        user?.email_verified && Date.now() / 1000 - user.auth_time < 300,
        'Sign in again before adding a passkey.',
      )
    if (path.endsWith('/options')) {
      for (const [k, v] of challenges)
        if (v.until < Date.now()) challenges.delete(k)
      const id = randomUUID()
      const options = register
        ? await generateRegistrationOptions({
            rpName: 'Crinkly',
            rpID,
            userName: user!.email!,
            userID: new TextEncoder().encode(user!.uid),
            attestationType: 'none',
            authenticatorSelection: {
              residentKey: 'required',
              userVerification: 'required',
            },
          })
        : await generateAuthenticationOptions({
            rpID,
            userVerification: 'required',
          })
      challenges.set(id, {
        challenge: options.challenge,
        until: Date.now() + 120000,
        uid: user?.uid,
        origin,
        register,
      })
      return { options, id }
    }
    const record = challenges.get(data.id)
    challenges.delete(data.id)
    requireState(
      record &&
        record.until > Date.now() &&
        record.origin === origin &&
        record.uid === user?.uid &&
        register === record.register,
    )
    const common = {
      expectedChallenge: record.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }
    const id = z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,1400}$/)
      .parse(data.response.id)
    const ref = db.doc('credentials/' + id)
    if (register) {
      const result = await verifyRegistrationResponse({
        ...common,
        response: data.response as RegistrationResponseJSON,
      })
      requireState(result.verified && result.registrationInfo)
      const { credential } = result.registrationInfo
      requireState(credential.id === id)
      await ref.create({
        uid: user!.uid,
        counter: credential.counter,
        publicKey: Buffer.from(credential.publicKey),
      })
      return { ok: true }
    }
    const key = await ref.get()
    requireState(key.exists)
    const result = await verifyAuthenticationResponse({
      ...common,
      response: data.response as AuthenticationResponseJSON,
      credential: {
        id,
        counter: key.get('counter'),
        publicKey: new Uint8Array(key.get('publicKey')),
      },
    })
    requireState(result.verified)
    const account = await auth.getUser(key.get('uid'))
    requireState(account.emailVerified && !account.disabled)
    await ref.update(
      { counter: result.authenticationInfo.newCounter },
      { lastUpdateTime: key.updateTime! },
    )
    return { token: await auth.createCustomToken(account.uid) }
  }
}
