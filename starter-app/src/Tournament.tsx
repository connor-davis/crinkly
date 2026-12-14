import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, Check, Trophy } from 'lucide-react'
import { Card } from './components/ui/card'
import { Input } from './components/ui/input'
import { Label } from './components/ui/label'
import { Button } from './components/ui/button'
import { Checkbox } from './components/ui/checkbox'
import { Choice } from './components/Choice'
import { type Role, roles } from './demo'
import { areas } from './model'
import { prizes, type Action, type Desk } from './desk'
import { call } from './api'
import { Bout } from './Bracket'
import { calendar } from './domain/calendar'

type Send = (a: Action) => void
const groups = {
  organiser: [
    [
      'Competition',
      'Start a competition, manage the draw and run the table.',
      1,
      2,
    ],
    ['Practice tools', 'Check a sample allocation or fee calculation.', 3, 4],
    [
      'Review tools',
      'Rehearse decisions and follow the audit checklist.',
      5,
      6,
      7,
    ],
  ],
  player: [
    ['Your tournament', 'Enter, confirm your seat and follow the draw.', 1],
    ['Practice tools', 'Try a sample registration, fixtures or swap.', 2, 3, 4],
  ],
  staff: [
    ['Match desk', 'Record cash, check-ins and frames.', 1],
    [
      'Practice tools',
      'Try the match worksheets without changing the tournament.',
      2,
      3,
      4,
    ],
  ],
} as const
export function Settings({ role, summary }: { role: Role; summary: string }) {
  return (
    <div className="settings workspace">
      <p className="ws-brief">{summary}</p>
      <div className="settingsGrid">
        {groups[role].map(([title, description, ...indexes]) => (
          <Card key={title} className="settingPanel settingsSection">
            <h2>{title}</h2>
            <p>{description}</p>
            {indexes.map((i) => {
              const [path, label] = areas[role][Number(i)]
              return (
                <Link className="settingRow" key={path} to={path}>
                  {label}
                  <ChevronRight size={17} />
                </Link>
              )
            })}
          </Card>
        ))}
        <Card className="settingPanel settingsSection">
          <h2>Account</h2>
          <p>Your profile and sign-in preferences.</p>
          <Link to="/account" className="settingRow">
            My account <ChevronRight size={17} />
          </Link>
          <Link to="/privacy" className="settingRow">
            Privacy notice <ChevronRight size={17} />
          </Link>
          <Link to="/terms" className="settingRow">
            Terms of use <ChevronRight size={17} />
          </Link>
        </Card>
      </div>
    </div>
  )
}
function Member({
  item,
  send,
  own,
}: {
  item: NonNullable<Desk['members']>[number]
  send: Send
  own: boolean
}) {
  const [role, setRole] = useState(item.role)
  return (
    <div className="memberRow">
      <strong>{item.email}</strong>
      {own ? (
        <span>Organiser · You</span>
      ) : (
        <>
          <Choice
            value={role}
            onChange={(v) => setRole(v as Role)}
            label={'Role for ' + item.email}
            options={roles.map((value) => ({
              value,
              label: value[0].toUpperCase() + value.slice(1),
            }))}
          />
          <Button
            disabled={role === item.role}
            onClick={() => send({ kind: 'role', role, target: item.id })}
          >
            Save role
          </Button>
        </>
      )}
    </div>
  )
}
function Entry({ d, send }: { d: Desk; send: Send }) {
  const [name, setName] = useState(''),
    [slots, setSlots] = useState<number[]>([]),
    [friday, setFriday] = useState(false)
  if (d.entry)
    return (
      <>
        <h2>{d.entry}</h2>
        <p>
          {d.seat
            ? 'Your qualifier · ' + d.seat
            : d.phase === 'Registration' || d.phase === 'Draw review'
              ? 'Entry received. Waiting for the approved draw.'
              : 'Reserve list'}
        </p>
        {d.accepted ? (
          <strong>Seat confirmed</strong>
        ) : (
          d.seat &&
          d.phase === 'Confirmation' && (
            <Button onClick={() => send({ kind: 'confirm' })}>
              Confirm my place
            </Button>
          )
        )}
      </>
    )
  if (d.phase !== 'Registration') return <p>Registration is closed.</p>
  return (
    <>
      <h2>Enter the tournament</h2>
      <Label>
        Public player name
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={28}
        />
      </Label>
      <p>Shown on the bracket and TV. Choose every slot you can attend.</p>
      <div className="slotGrid">
        {calendar(d.monday).qualifiers.map((q, i) => (
          <Label key={q.id} className="choice">
            <Checkbox
              checked={slots.includes(i)}
              onCheckedChange={(v) =>
                setSlots(v ? [...slots, i] : slots.filter((x) => x !== i))
              }
            />
            {q.id} · {['Mon', 'Tue', 'Wed', 'Thu'][Math.floor(i / 2)]}{' '}
            {i % 2 ? '18:30' : '17:00'}
          </Label>
        ))}
      </div>
      <Label className="choice">
        <Checkbox
          checked={friday}
          onCheckedChange={(v) => setFriday(v === true)}
        />
        I can check in on Friday by 17:00
      </Label>
      <Button
        disabled={!friday || !slots.length || name.trim().length < 2}
        onClick={() => send({ kind: 'join', slots, name, friday: true })}
      >
        Submit entry
      </Button>
    </>
  )
}
function Table({ d, send, admin }: { d: Desk; send: Send; admin: boolean }) {
  const m = d.fixtures[d.current]
  const [margin, setMargin] = useState(''),
    [reason, setReason] = useState('')
  const reasons = [
    'Concession',
    'Official ruling',
    'Time limit',
    'Lag',
  ] as const
  const finished =
    m.advance || Math.max(m.x, m.y) === (m.id === 'Final' ? 4 : 3)
  const active = d.attendance[m.a] && d.attendance[m.b]
  return (
    <>
      <h2>
        {m.id} · {m.day} {m.time}
      </h2>
      <Bout m={m} />
      {finished ? (
        <>
          <p>
            {m[m.advance ?? (m.x > m.y ? 'a' : 'b')]}{' '}
            {m.advance ? 'advances by walkover · 0–0' : 'wins the match'}
          </p>
          {admin ? (
            <Button onClick={() => send({ kind: 'approve' })}>
              Approve result
            </Button>
          ) : (
            <p>Awaiting organiser approval.</p>
          )}
        </>
      ) : !active ? (
        <>
          <p>
            {d.current < 8
              ? 'Collect R100 once per entrant. Check in by 30 minutes after the scheduled start.'
              : 'Friday check-in by 17:00. No grace period or replacements.'}
          </p>
          {(['a', 'b'] as const).map((side) => (
            <div className="checkLine" key={side}>
              <strong>{m[side]}</strong>
              {d.paid.includes(m[side]) ? (
                <span>R100 paid</span>
              ) : (
                <Button onClick={() => send({ kind: 'cash', side })}>
                  Record R100 cash
                </Button>
              )}
              {d.attendance[m[side]] ? (
                <span>
                  <Check size={16} /> Present
                </span>
              ) : (
                <>
                  <Button
                    disabled={!d.paid.includes(m[side])}
                    onClick={() => send({ kind: 'check', side, present: true })}
                  >
                    Check in
                  </Button>
                  {d.attendance[m[side]] === false ? (
                    <span>Absent</span>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() =>
                        send({ kind: 'check', side, present: false })
                      }
                    >
                      Absent
                    </Button>
                  )}
                </>
              )}
            </div>
          ))}
          {d.attendance[m.a] === false && d.attendance[m.b] === false && (
            <p role="alert">Vacant slot. Suspend play for organiser review.</p>
          )}
        </>
      ) : (
        <>
          <h2>Frame {m.x + m.y + 1}</h2>
          <Label>
            Balls remaining
            <Choice
              label="Balls remaining"
              value={margin}
              onChange={setMargin}
              options={[
                { value: '', label: 'Choose margin' },
                ...Array.from({ length: 8 }, (_, i) => ({
                  value: String(i),
                  label: String(i),
                })),
                { value: 'abnormal', label: 'Abnormal finish' },
              ]}
            />
          </Label>
          {margin === 'abnormal' && (
            <Choice
              label="Reason"
              value={reason}
              onChange={setReason}
              options={[
                { value: '', label: 'Select reason' },
                ...reasons.map((value) => ({ value, label: value })),
              ]}
            />
          )}
          <div className="slotGrid">
            {(['a', 'b'] as const).map((side) => (
              <Button
                key={side}
                disabled={!margin || (margin === 'abnormal' && !reason)}
                onClick={() => {
                  send({
                    kind: 'frame',
                    side,
                    margin: margin === 'abnormal' ? null : Number(margin),
                    reason:
                      margin === 'abnormal'
                        ? (reasons.find((r) => r === reason) ?? null)
                        : null,
                  })
                  setMargin('')
                  setReason('')
                }}
              >
                {m[side]} wins
              </Button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
function Stage({ d, send, admin }: { d: Desk; send: Send; admin: boolean }) {
  const [monday, setMonday] = useState(
    d.monday
      ? new Date(calendar(d.monday).nextEarliest + 7200000)
          .toISOString()
          .slice(0, 10)
      : '2027-02-08',
  )
  if (d.phase === 'Playing')
    return <Table key={d.current} d={d} send={send} admin={admin} />
  if (d.phase === 'Reconciliation' || d.phase === 'Complete') {
    const m = d.fixtures.at(-1)!,
      w = m.advance ?? (m.x > m.y ? 'a' : 'b'),
      p = prizes(d.pot)
    return (
      <>
        <Trophy className="gold" />
        <h2>{m[w]} · Champion</h2>
        <p>Runner-up · {m[w === 'a' ? 'b' : 'a']}</p>
        <Bout m={m} />
        <p>
          Champion R{p.champion} · Runner-up R{p.runnerUp}. Pay out manually
          after checking cash.
        </p>
        {admin && d.phase === 'Reconciliation' && (
          <Button onClick={() => send({ kind: 'finish' })}>
            Confirm reconciliation and finish
          </Button>
        )}
        {admin && d.phase === 'Complete' && (
          <>
            <Label>
              Next tournament Monday
              <Input
                type="date"
                value={monday}
                onChange={(e) => setMonday(e.target.value)}
              />
            </Label>
            <Button onClick={() => send({ kind: 'start', monday })}>
              Archive and start next tournament
            </Button>
          </>
        )}
      </>
    )
  }
  if (!admin)
    return <p>The match desk opens when the organiser locks the draw.</p>
  switch (d.phase) {
    case 'Setup':
      return (
        <>
          <h2>New tournament</h2>
          <p>16 singles players · 8 qualifiers · R100 cash entry</p>
          <Label>
            Competition Monday
            <Input
              type="date"
              value={monday}
              onChange={(e) => setMonday(e.target.value)}
            />
          </Label>
          <Button onClick={() => send({ kind: 'start', monday })}>
            Open registration
          </Button>
        </>
      )
    case 'Registration':
      return (
        <>
          <h2>{d.players} entries</h2>
          <p>
            Players enter through Settings. Fill the field with fictional
            players to practise the full competition.
          </p>
          {d.players < 20 && (
            <Button variant="outline" onClick={() => send({ kind: 'fill' })}>
              Fill with sample players
            </Button>
          )}
          <Button
            disabled={d.players < 16}
            onClick={() => send({ kind: 'draw' })}
          >
            Close entries and prepare draw
          </Button>
        </>
      )
    case 'Draw review':
      return (
        <>
          <h2>Check all eight pairings</h2>
          <p>{d.waiting} reserves · Private until approved</p>
          <div className="slotGrid">
            {d.fixtures.slice(0, 8).map((m) => (
              <div className="seat" key={m.id}>
                <small>
                  {m.id} · {m.day} {m.time}
                </small>
                <strong>
                  {m.a} / {m.b}
                </strong>
              </div>
            ))}
          </div>
          <Button onClick={() => send({ kind: 'release' })}>
            Approve and publish draw
          </Button>
        </>
      )
    case 'Confirmation':
      return (
        <>
          <h2>{d.confirmed} of 16 confirmed</h2>
          <p>
            Each registered player must confirm their own place. Only generated
            sample players can confirm together.
          </p>
          <Button
            variant="outline"
            onClick={() => send({ kind: 'confirmSamples' })}
          >
            Confirm sample players
          </Button>
          <Button
            disabled={d.confirmed !== 16}
            onClick={() => send({ kind: 'lock' })}
          >
            Lock draw and begin play
          </Button>
        </>
      )
  }
}
export function Tournament({
  role,
  uid,
  path,
  desk,
  offline,
}: {
  role: Role
  uid: string
  path: string
  desk?: Desk
  offline: boolean
}) {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  const d = desk
  async function send(action: Action) {
    if (!d || offline || busy) return
    setBusy(true)
    setNotice('')
    try {
      await call('act', {
        id: crypto.randomUUID(),
        revision: d.revision,
        action,
      })
      setNotice('Saved · Changes verified')
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : 'Could not confirm the update. Review before retrying.',
      )
    } finally {
      setBusy(false)
    }
  }
  const users = path === '/organiser/users'
  return (
    <div className="settings workspace">
      <h2>
        {users
          ? 'Users and roles'
          : d?.monday
            ? 'Week of ' + d.monday
            : 'Tournament'}
      </h2>
      <p>
        {users
          ? 'Only organisers can change access. You cannot edit your own role.'
          : 'Local rehearsal · Stages advance manually. No real money changes hands.'}
      </p>
      {notice && (
        <p role="status" className="gold">
          {notice}
        </p>
      )}
      {offline && <p role="alert">Offline · Changes are disabled</p>}
      {!d ? (
        <p>Waiting for the organiser to start a tournament.</p>
      ) : (
        <fieldset
          disabled={busy || offline}
          className={users ? 'min-w-0' : 'settingsGrid'}
        >
          {users ? (
            <Card className="settingPanel">
              {d.members?.map((item) => (
                <Member
                  key={item.id + item.role}
                  item={item}
                  own={uid === item.id}
                  send={send}
                />
              ))}
            </Card>
          ) : (
            <>
              <Card className="settingPanel">
                {role === 'player' ? (
                  <Entry d={d} send={send} />
                ) : (
                  <Stage d={d} send={send} admin={role === 'organiser'} />
                )}
              </Card>
              <Card className="settingPanel">
                <h2>{d.phase}</h2>
                <p>
                  {d.players} entries · {d.confirmed} confirmed · {d.waiting}{' '}
                  reserves
                </p>
                {role !== 'player' && <p>Cash received · R{d.pot}</p>}
                <Link to="/bracket" className="textLink">
                  View bracket <ChevronRight size={16} />
                </Link>
                {d.activity?.length ? (
                  <>
                    <h2>Recent activity</h2>
                    {d.activity.slice(0, 6).map((line) => (
                      <small key={line}>{line}</small>
                    ))}
                  </>
                ) : null}
              </Card>
            </>
          )}
        </fieldset>
      )}
    </div>
  )
}
