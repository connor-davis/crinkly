import { useState, useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  signInWithCustomToken,
} from 'firebase/auth'
import {
  LogOut,
  KeyRound,
  Settings2,
  ChevronRight,
  UserRound,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { Avatar, AvatarImage, AvatarFallback } from './components/ui/avatar'
import { Card } from './components/ui/card'
import { Input } from './components/ui/input'
import { Label } from './components/ui/label'
import { auth } from './firebase'
import { call } from './api'
import { type Role } from './demo'
import { areas } from './model'
import './account.css'

export type Profile = { name?: string; picture?: string }
export function Identity({ profile }: { profile?: Profile }) {
  const user = auth.currentUser
  const name =
    profile?.name ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    'Account'
  return (
    <>
      <Avatar className="size-10 shrink-0">
        <AvatarImage alt="" src={profile?.picture} />
        <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span className="identity">
        <strong>{name}</strong>
        <small title={user?.email ?? ''}>{user?.email}</small>
      </span>
    </>
  )
}
export function AccountLinks({
  profile,
  role,
  onFollow,
}: {
  profile?: Profile
  role?: Role
  onFollow?: () => void
}) {
  const navigate = useNavigate()
  return (
    <>
      {role && (
        <Link
          onClick={onFollow}
          className="footerAction"
          to={areas[role][0][0]}
        >
          <Settings2 size={18} />
          Settings
        </Link>
      )}
      {auth.currentUser ? (
        <div className="userBar">
          <Link to="/account" onClick={onFollow} aria-label="Manage account">
            <Identity profile={profile} />
          </Link>
          <Button
            variant="ghost"
            className="px-2"
            aria-label="Sign out"
            title="Sign out"
            onClick={async () => {
              await signOut(auth)
              onFollow?.()
              await navigate({ to: '/account' })
            }}
          >
            <LogOut />
          </Button>
        </div>
      ) : (
        <Link onClick={onFollow} className="footerAction" to="/account">
          <UserRound size={18} />
          Sign in
        </Link>
      )}
    </>
  )
}
async function passkey(add: boolean) {
  const { startAuthentication, startRegistration } =
    await import('@simplewebauthn/browser')
  const base = add ? 'key/add/' : 'key/login/'
  const { id, options } = await call<{
    id: string
    options: Parameters<typeof startAuthentication>[0]['optionsJSON'] &
      Parameters<typeof startRegistration>[0]['optionsJSON']
  }>(base + 'options')
  const response = add
    ? await startRegistration({ optionsJSON: options })
    : await startAuthentication({ optionsJSON: options })
  const result = await call<{ token?: string }>(base + 'verify', {
    id,
    response,
  })
  if (result.token) await signInWithCustomToken(auth, result.token)
}
function KeyButton({
  add,
  run,
}: {
  add: boolean
  run: (job: () => Promise<string>) => void
}) {
  if (!window.PublicKeyCredential) return null
  if (location.hostname !== 'localhost')
    return (
      <a
        className="textLink"
        href={'http://localhost:' + location.port + '/account'}
      >
        Use localhost for passkeys <ChevronRight />
      </a>
    )
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() =>
        run(async () => {
          await passkey(add)
          return add ? 'Passkey added.' : 'Signed in.'
        })
      }
    >
      <KeyRound />
      {add ? 'Add a passkey' : 'Sign in with a passkey'}
    </Button>
  )
}
async function thumbnail(file: File) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 5_000_000
  )
    throw Error('Choose a PNG, JPG or WebP under 5 MB.')
  const bitmap = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const size = Math.min(bitmap.width, bitmap.height)
  c.getContext('2d')!.drawImage(
    bitmap,
    (bitmap.width - size) / 2,
    (bitmap.height - size) / 2,
    size,
    size,
    0,
    0,
    128,
    128,
  )
  bitmap.close()
  return c.toDataURL('image/jpeg', 0.84)
}
export function Account({
  profile,
  setup = false,
  children,
}: {
  profile?: Profile
  setup?: boolean
  children?: ReactNode
}) {
  const [mode, setMode] = useState<'signin' | 'create' | 'recover'>(
    setup ? 'create' : 'signin',
  )
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [code, setCode] = useState('')
  const [name, setName] = useState<string>(),
    [picture, setPicture] = useState<string>()
  const [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false)
  const user = auth.currentUser
  const navigate = useNavigate()
  useEffect(() => {
    setName(undefined)
    setPicture(undefined)
    setPassword('')
    setEmail('')
    setStatus('')
    setMode(setup ? 'create' : 'signin')
  }, [user?.uid, setup])
  async function run(job: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      setStatus(await job())
    } catch (e) {
      setStatus(
        e instanceof Error && e.constructor === Error && e.message.length < 100
          ? e.message
          : 'Could not finish. Check your details or try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  const title =
    mode === 'create'
      ? 'Create account'
      : mode === 'recover'
        ? 'Reset password'
        : 'Sign in'
  return (
    <div className="settings">
      <h1>{setup ? 'Set up Crinkly' : user ? 'My account' : title}</h1>
      <p>
        {setup
          ? 'Verify your email and enter the one-time code from the setup console to become the first organiser.'
          : user
            ? 'Manage your identity and sign-in security.'
            : 'Use a test email and a unique test password. Local mail goes to the emulator console.'}
      </p>
      <div className="settingsGrid">
        <Card className="settingPanel">
          {!user ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                run(async () => {
                  if (mode === 'recover') {
                    await sendPasswordResetEmail(auth, email).catch((e) => {
                      if (e.code !== 'auth/user-not-found') throw e
                    })
                    return 'If an account exists, check the emulator console for a reset link.'
                  }
                  if (mode === 'create') {
                    const result = await createUserWithEmailAndPassword(
                      auth,
                      email,
                      password,
                    )
                    await sendEmailVerification(result.user)
                    return 'Verification link sent to the emulator console.'
                  }
                  await signInWithEmailAndPassword(auth, email, password)
                  return ''
                })
              }}
            >
              <Label>
                Email address
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Label>
              {mode !== 'recover' && (
                <Label>
                  Password
                  <Input
                    type="password"
                    minLength={mode === 'create' ? 8 : 1}
                    required
                    autoComplete={
                      mode === 'signin' ? 'current-password' : 'new-password'
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Label>
              )}
              {mode === 'create' && (
                <p>
                  Use at least eight characters. Review the{' '}
                  <Link to="/privacy">privacy notice</Link> and{' '}
                  <Link to="/terms">terms of use</Link> before creating an
                  account.
                </p>
              )}
              <Button disabled={busy} type="submit">
                {title}
              </Button>
              {mode === 'signin' && <KeyButton add={false} run={run} />}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setMode(mode === 'signin' ? 'create' : 'signin')
                    setStatus('')
                  }}
                >
                  {mode === 'signin' ? 'Create account' : 'Back to sign in'}
                </Button>
                {mode === 'signin' && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setMode('recover')}
                  >
                    Forgot password?
                  </Button>
                )}
              </div>
            </form>
          ) : !profile || setup ? (
            <>
              <h2>{setup ? 'First organiser' : 'Activate account'}</h2>
              <p>{user.email}</p>
              {setup && (
                <Label>
                  Setup code
                  <Input
                    type="password"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </Label>
              )}
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await user.reload()
                    await user.getIdToken(true)
                    await call(setup ? 'setup' : 'enrol', { code })
                    if (setup) await navigate({ to: '/organiser/tournament' })
                    return 'Account ready.'
                  })
                }
              >
                {setup ? 'Complete setup' : 'I verified my email'}
              </Button>
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  run(async () => {
                    await sendEmailVerification(user)
                    return 'Check the emulator console for a new verification link.'
                  })
                }
              >
                Resend verification
              </Button>
              <Button variant="ghost" onClick={() => signOut(auth)}>
                Switch account
              </Button>
            </>
          ) : (
            <>
              <h2>Profile</h2>
              <div className="profileLine">
                <Identity
                  profile={{
                    ...profile,
                    name: name ?? profile.name,
                    picture: picture ?? profile.picture,
                  }}
                />
              </div>
              <Label>
                Display name
                <Input
                  maxLength={28}
                  value={
                    name ??
                    profile.name ??
                    user.displayName ??
                    user.email?.split('@')[0] ??
                    ''
                  }
                  onChange={(e) => setName(e.target.value)}
                />
              </Label>
              <Label>
                Profile image
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file)
                      run(async () => {
                        setPicture(await thumbnail(file))
                        return 'Picture ready to save.'
                      })
                  }}
                />
              </Label>
              {(picture ?? profile.picture) && (
                <Button variant="ghost" onClick={() => setPicture('')}>
                  Remove picture
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await call('profile', {
                      name:
                        name ??
                        profile.name ??
                        user.displayName ??
                        user.email?.split('@')[0],
                      picture: picture ?? profile.picture ?? '',
                    })
                    return 'Profile saved.'
                  })
                }
              >
                Save profile
              </Button>
            </>
          )}
          {status && <p role="status">{status}</p>}
        </Card>
        <Card className="settingPanel">
          {user && profile && !setup ? (
            <>
              <h2>Security</h2>
              <p>
                Use your device to sign in, or reset your password by email.
              </p>
              <KeyButton add run={run} />
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await sendPasswordResetEmail(auth, user.email!)
                    return 'Reset link sent to the emulator console.'
                  })
                }
              >
                Send password reset link
              </Button>
              <Button variant="ghost" onClick={() => signOut(auth)}>
                Sign out of this device
              </Button>
            </>
          ) : (
            (children ?? (
              <>
                <h2>Account access</h2>
                <p>
                  In local testing, open the verification link printed by the
                  Auth emulator, then return here.
                </p>
              </>
            ))
          )}
          <div className="legalLinks">
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms of use</Link>
          </div>
        </Card>
      </div>
    </div>
  )
}
