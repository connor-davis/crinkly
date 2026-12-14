import { Week, weekDates } from './week'
import { Account, AccountLinks, type Profile } from './Account'
import { snapshot, installation } from './desk'
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  SheetClose,
} from './components/ui/sheet'
import { Ellipsis } from 'lucide-react'
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import {
  Link,
  Outlet,
  useParams,
  useLocation,
  useNavigate,
} from '@tanstack/react-router'
import { z } from 'zod'
import { onAuthStateChanged, signInWithEmailAndPassword } from 'firebase/auth'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleUserRound,
  GitFork,
  LayoutGrid,
  Maximize,
  Monitor,
  Radio,
  ShieldCheck,
  Trophy,
  UserRound,
  UsersRound,
} from 'lucide-react'
import { Badge } from './components/ui/badge'
import { ScrollArea } from './components/ui/scroll-area'
import { Button } from './components/ui/button'
import { eventId, roles, type Role } from './demo'
import { auth, useRecord } from './firebase'
import { board, areas, type Match } from './model'
import { Bracket, Mark, PrizeChart } from './Bracket'
import './shell.css'

const Schedule = lazy(() =>
  import('./MatchPages').then((m) => ({ default: m.Schedule })),
)
const MatchDetail = lazy(() =>
  import('./MatchPages').then((m) => ({ default: m.MatchDetail })),
)
const PlayingRules = lazy(() =>
  import('./MatchPages').then((m) => ({ default: m.PlayingRules })),
)
const Settings = lazy(() =>
  import('./Tournament').then((m) => ({ default: m.Settings })),
)
const Tournament = lazy(() =>
  import('./Tournament').then((m) => ({ default: m.Tournament })),
)
const Workspace = lazy(() =>
  import('./Workspaces').then((m) => ({ default: m.Workspace })),
)
const crest =
  import.meta.env.DEV &&
  Object.keys(import.meta.glob('./crest.local.png')).length
    ? '/src/crest.local.png'
    : '/ball.svg'
const membership = z.object({
  role: z.enum(roles),
  name: z.string().optional(),
  picture: z.string().optional(),
})
const view = snapshot
const session = createContext<{
  uid?: string
  profile?: Profile
  demo?: boolean
  role?: Role
  failed?: boolean
  ready: boolean
}>({ ready: false })
const publicBoard = createContext<{
  matches?: Match[]
  phase?: string
  cached?: boolean
  error?: boolean
}>({})
const nav = [
  ['/', 'Overview', LayoutGrid],
  ['/bracket', 'Bracket', GitFork],
  ['/schedule', 'Schedule', CalendarDays],
  ['/rules', 'Rules', BookOpen],
  ['/tv', 'TV view', Monitor],
] as const
const titles = { player: 'Player', staff: 'Staff', organiser: 'Organiser' }

export function Shell() {
  const path = useLocation({ select: (s) => s.pathname })
  const [uid, setUid] = useState<string>()
  const [ready, setReady] = useState(false)
  const [connected, setConnected] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setConnected(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  useEffect(
    () =>
      onAuthStateChanged(auth, (user) => {
        setUid(user?.uid)
        setReady(true)
      }),
    [],
  )
  const grant = useRecord(
    uid ? 'events/' + eventId + '/members/' + uid : undefined,
    membership,
  )
  const role = grant?.value?.role
  const data = useRecord('publicCompetitions/' + eventId, board)
  const install = useRecord('publicCompetitions/installation', installation)
  const [open, setOpen] = useState(false)
  const isTV = path === '/tv'
  return (
    <session.Provider
      value={{
        uid,
        role,
        profile: grant?.value,
        demo: install?.value?.demo,
        failed: grant?.error,
        ready,
      }}
    >
      <publicBoard.Provider
        value={{
          matches: data?.value?.matches,
          phase: data?.value?.phase,
          cached: !connected || data?.cached || grant?.cached,
          error: data?.error,
        }}
      >
        <div className={isTV ? 'cinema' : 'appFrame'}>
          {!isTV && (
            <aside className="navRail">
              <Link className="brand" to="/">
                <img src={crest} width="60" height="60" alt="" />
                <span>
                  Crinkly<small>Waterfall</small>
                </span>
              </Link>
              <ScrollArea className="navScroll">
                <nav aria-label="Championship">
                  {nav.map(([to, title, Icon]) => (
                    <Link to={to} key={to} activeOptions={{ exact: true }}>
                      <Icon size={19} />
                      {title}
                    </Link>
                  ))}
                  <Sheet open={open} onOpenChange={setOpen}>
                    <SheetTrigger asChild>
                      <Button className="mobileMore" variant="plain">
                        <Ellipsis />
                        More
                      </Button>
                    </SheetTrigger>
                    <SheetContent
                      side="bottom"
                      aria-describedby={undefined}
                      className="p-6 pb-10 shadow-none"
                    >
                      <SheetTitle>Crinkly Waterfall</SheetTitle>
                      <SheetClose asChild>
                        <Link className="footerAction" to="/tv">
                          <Monitor />
                          TV view
                        </Link>
                      </SheetClose>
                      <AccountLinks
                        role={role}
                        profile={grant?.value}
                        onFollow={() => setOpen(false)}
                      />
                    </SheetContent>
                  </Sheet>
                </nav>
              </ScrollArea>
              <footer className="railEnd">
                <AccountLinks role={role} profile={grant?.value} />
              </footer>
            </aside>
          )}
          <div className="contentColumn">
            {!isTV && (
              <div className="topLine">
                <Link className="compactBrand" to="/">
                  <img src={crest} alt="" width="43" height="43" />
                  Crinkly
                </Link>
                <span className="crumb">
                  <Trophy size={16} />
                  Pool Championship <ChevronRight size={15} />
                  {role && path === '/' + role
                    ? 'Settings'
                    : (nav.find(([to]) => path === to)?.[1] ??
                      Object.values(areas)
                        .flat()
                        .find(([url]) => url === path)?.[1] ??
                      (path.startsWith('/matches')
                        ? 'Match details'
                        : path === '/privacy'
                          ? 'Privacy'
                          : path === '/terms'
                            ? 'Terms of use'
                            : 'Account'))}
                </span>
                <div className="flex items-center gap-4">
                  <Badge variant="outline" className="demoFlag">
                    Demo
                  </Badge>
                </div>
              </div>
            )}
            <main className="scene">
              {(!connected || data?.cached) && (
                <p className="warn" role="status">
                  Offline · Last known scores
                </p>
              )}
              <Suspense fallback={<p role="status">Loading page…</p>}>
                <Week.Provider value={weekDates(data?.value?.monday)}>
                  <Outlet />
                </Week.Provider>
              </Suspense>
            </main>
            {!isTV && (
              <footer className="pageFoot">
                <span>Crinkly Waterfall · All times SAST</span>
                <Link to="/privacy">Privacy</Link>
                <Link to="/terms">Terms of use</Link>
              </footer>
            )}
          </div>
        </div>
      </publicBoard.Provider>
    </session.Provider>
  )
}
function WithMatches({
  children,
}: {
  children: (matches: Match[]) => ReactNode
}) {
  const { matches, error } = useContext(publicBoard)
  const path = useLocation({ select: (s) => s.pathname })
  if (matches?.length === 0 && ['/tv', '/bracket', '/schedule'].includes(path))
    return (
      <div className="notice">
        <h1>Awaiting draw</h1>
        <p>The schedule and bracket appear here after organiser approval.</p>
        <Link className="textLink" to="/">
          Overview
        </Link>
      </div>
    )
  return matches ? (
    children(matches)
  ) : (
    <p role="status" className="notice">
      {error
        ? 'Scoreboard unavailable. Check the local emulators.'
        : 'Connecting to the scoreboard…'}
    </p>
  )
}
function Live({ m }: { m: Match }) {
  return (
    <Link className="liveBox" to="/matches/$matchId" params={{ matchId: m.id }}>
      <div className="liveMeta">
        <span>
          <Radio size={16} />
          Live · {m.id}
        </span>
        Table 1 <i /> Best of {m.id === 'Final' ? 7 : 5}
      </div>
      <div className="liveScore" aria-live="polite">
        <span>{m.a}</span>
        <b key={'a' + m.x}>{m.x}</b>
        <i>:</i>
        <b key={'b' + m.y}>{m.y}</b>
        <span>{m.b}</span>
      </div>
      <div className="liveMore">
        Provisional score <ArrowRight size={15} />
      </div>
    </Link>
  )
}
function Progress({ matches }: { matches: Match[] }) {
  const count = matches.filter((m) => m.status === 'Approved').length
  return (
    <section className="progressBlock">
      <div className="progressTop">
        <h2>Event progress</h2>
        <strong>
          {count} / {matches.length}
        </strong>
      </div>
      <svg
        viewBox="0 0 300 16"
        width="100%"
        role="img"
        aria-label={count + ' of ' + matches.length + ' matches approved'}
      >
        {matches.map((m, i) => (
          <rect
            key={m.id}
            className={m.status === 'Approved' ? 'progressPiece' : ''}
            style={{ animationDelay: i * 55 + 'ms' }}
            x={i * 20}
            width="16"
            height="13"
            rx="1"
            fill={
              m.status === 'Approved'
                ? '#dfba58'
                : m.status === 'Provisional'
                  ? '#ebede8'
                  : '#393b40'
            }
          />
        ))}
      </svg>
      <div className="progressTop">
        <small>Qualifiers</small>
        <small>Final</small>
      </div>
    </section>
  )
}
function champion(matches: Match[]) {
  const m = matches.find((f) => f.id === 'Final' && f.status === 'Approved')
  return m ? m[m.advance ?? (m.x > m.y ? 'a' : 'b')] : 'Pending'
}
function NextUp({ matches }: { matches: Match[] }) {
  return (
    <section className="upNext">
      <h2>
        {matches.some((m) => m.status === 'Scheduled') ? 'Up next' : 'Schedule'}
      </h2>
      {!matches.length && <p>Fixtures appear after draw approval.</p>}
      {matches
        .filter((m) => m.status === 'Scheduled')
        .slice(0, 3)
        .map((m) => (
          <Link key={m.id} to="/matches/$matchId" params={{ matchId: m.id }}>
            <span>
              {m.time}
              <small>{m.id}</small>
            </span>
            <div>
              {[m.a, m.b].map((p, i) => (
                <div key={i}>
                  <Mark name={p} />
                  {p}
                </div>
              ))}
            </div>
            <ChevronRight size={16} />
          </Link>
        ))}
      <Link to="/schedule" className="textLink">
        Full schedule <ArrowRight size={15} />
      </Link>
    </section>
  )
}
export function Championship() {
  const { range } = useContext(Week)
  const { phase } = useContext(publicBoard)
  const { role } = useContext(session)
  const install = useRecord('publicCompetitions/installation', installation)
  if (!install?.value)
    return (
      <p role="status">
        {install?.error ? 'Installation unavailable' : 'Connecting…'}
      </p>
    )
  if (!install.value.ready) return <Account setup />
  return (
    <WithMatches>
      {(matches) => {
        const current = matches.find((m) => m.status === 'Provisional')
        return (
          <div className="overview">
            <div className="boardMain">
              <section className="cover">
                <div className="coverCopy">
                  <span>
                    <CalendarDays size={16} />
                    {range}
                  </span>
                  <h1>
                    Pool
                    <br />
                    Championship
                  </h1>
                  <p>
                    Crinkly Waterfall <i /> 16 players <i /> Singles
                  </p>
                </div>
              </section>
              {current && <Live m={current} />}
              {!current && (
                <div className="liveBox">
                  <strong>
                    {phase === 'Complete' || phase === 'Reconciliation'
                      ? 'Champion · ' + champion(matches)
                      : phase || 'Ready for setup'}
                  </strong>
                  <Link
                    className="textLink"
                    to={
                      role === 'organiser'
                        ? '/organiser/tournament'
                        : role === 'staff'
                          ? '/staff/table'
                          : role === 'player'
                            ? '/player/entry'
                            : '/account'
                    }
                  >
                    {role ? 'Open tournament' : 'Sign in'}{' '}
                    <ArrowRight size={16} />
                  </Link>
                </div>
              )}
              {matches.length > 0 && (
                <Bracket
                  matches={matches}
                  full={
                    phase === 'Playing' &&
                    matches.slice(0, 8).some((m) => m.status !== 'Approved')
                  }
                />
              )}
            </div>
            <aside className="dashboardRail">
              {matches.length > 0 && <Progress matches={matches} />}
              <NextUp matches={matches} />
              <PrizeChart />
            </aside>
          </div>
        )
      }}
    </WithMatches>
  )
}
export function BoardPage() {
  const { range } = useContext(Week)
  return (
    <WithMatches>
      {(matches) => (
        <>
          <div className="pageOverline">
            <Trophy size={15} /> Crinkly Waterfall · {range}
          </div>
          <ScrollArea
            orientation="horizontal"
            className="tickerRail"
            viewportProps={{ tabIndex: 0, 'aria-label': 'Latest scores' }}
          >
            <div className="ticker">
              {matches
                .filter((m) => m.status !== 'Scheduled')
                .reverse()
                .map((m) => (
                  <Link
                    to="/matches/$matchId"
                    key={m.id}
                    params={{ matchId: m.id }}
                  >
                    <small>
                      {m.status === 'Approved'
                        ? m.id + ' · FT'
                        : m.id + ' · Live'}
                    </small>
                    <div>
                      {m.a}
                      <b key={'a' + m.x}>{m.x}</b>
                    </div>
                    <div>
                      {m.b}
                      <b key={'b' + m.y}>{m.y}</b>
                    </div>
                  </Link>
                ))}
            </div>
          </ScrollArea>
          <Bracket full matches={matches} />
        </>
      )}
    </WithMatches>
  )
}
export function SchedulePage() {
  return (
    <WithMatches>{(matches) => <Schedule matches={matches} />}</WithMatches>
  )
}
export function RulesPage() {
  return <PlayingRules />
}
export function FixturePage() {
  const { matchId } = useParams({ strict: false })
  return (
    <WithMatches>
      {(matches) => <MatchDetail matches={matches} matchId={matchId ?? ''} />}
    </WithMatches>
  )
}
export function Cinema() {
  return (
    <WithMatches>
      {(matches) => {
        const current = matches.find((m) => m.status === 'Provisional')
        return (
          <>
            <div className="tvHead">
              <Link to="/" className="textLink">
                <ArrowLeft size={18} />
                Overview
              </Link>
              <strong>Crinkly Waterfall · Demo</strong>
              {document.fullscreenEnabled && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    document.fullscreenElement
                      ? document.exitFullscreen()
                      : document.documentElement.requestFullscreen()
                  }
                >
                  <Maximize />
                  Fullscreen
                </Button>
              )}
            </div>
            {current && <Live m={current} />}
            <Bracket matches={matches} tv />
          </>
        )
      }}
    </WithMatches>
  )
}
const roleText = {
  player: 'Register and see your fixtures',
  staff: 'Check arrivals and record frames',
  organiser: 'Manage the draw and review results',
}
export function Access() {
  const { cached } = useContext(publicBoard)
  const { uid, role, failed, ready, profile, demo } = useContext(session)
  const path = useLocation({ select: (s) => s.pathname })
  const base = 'events/' + eventId
  const info = useRecord(
    role
      ? base + (role === 'player' ? '/entries/' + uid : '/views/' + role)
      : undefined,
    view,
  )
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  async function enter(r: Role) {
    setBusy(true)
    setError(false)
    try {
      await signInWithEmailAndPassword(
        auth,
        r + '@example.test',
        'demo-pool-2027',
      )
      if (!path.startsWith('/' + r + '/') && path !== '/' + r)
        await navigate({ to: areas[r][0][0] })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  if (!ready) return <p role="status">Checking sign-in…</p>
  if (uid && (path === '/account' || (!role && failed)))
    return <Account profile={profile} />
  if (!uid)
    return (
      <Account>
        {demo ? (
          <div className="access">
            <CircleUserRound size={36} className="gold" />
            <h1>Demo accounts</h1>
            <p>Choose your role for the local championship.</p>
            {roles.map((r, i) => {
              const Icon = [UserRound, UsersRound, ShieldCheck][i]
              return (
                <Button
                  key={r}
                  variant="outline"
                  disabled={busy}
                  className="roleChoice"
                  aria-label={titles[r]}
                  onClick={() => enter(r)}
                >
                  <Icon />
                  <span>
                    {titles[r]}
                    <small>{roleText[r]}</small>
                  </span>
                  <ChevronRight />
                </Button>
              )
            })}
            {error && (
              <p role="alert">
                Sign-in failed. Check the local emulators and demo accounts.
              </p>
            )}
          </div>
        ) : undefined}
      </Account>
    )
  const allowed = role && areas[role].some(([to]) => to === path)
  return (
    <>
      <div className="accountTop">
        <h1>Settings</h1>
      </div>
      {failed || info?.error ? (
        <p role="alert">Access unavailable</p>
      ) : role && info?.value ? (
        <>
          {path !== '/' + role && (
            <nav className="areaNav" aria-label="Settings">
              {areas[role].map(([to, label]) => (
                <Link to={to} key={to} activeOptions={{ exact: true }}>
                  {label}
                </Link>
              ))}
            </nav>
          )}
          {!allowed ? (
            <p role="alert">This page requires a different role.</p>
          ) : path === '/' + role ? (
            <Settings role={role} summary={info.value.summary} />
          ) : [
              '/organiser/tournament',
              '/organiser/users',
              '/player/entry',
              '/staff/table',
            ].includes(path) ? (
            <Tournament
              key={uid + path}
              uid={uid}
              path={path}
              role={role}
              desk={info.value.desk}
              offline={!!info.cached || !!cached}
            />
          ) : (
            <WithMatches>
              {(matches) => (
                <Workspace
                  key={uid + path}
                  uid={uid}
                  path={path}
                  matches={matches}
                />
              )}
            </WithMatches>
          )}
        </>
      ) : (
        <p role="status">Checking access…</p>
      )}
    </>
  )
}
export function Missing() {
  return (
    <div className="notice">
      <h1>Page unavailable</h1>
      <Link className="textLink" to="/">
        Return to the championship
      </Link>
    </div>
  )
}
