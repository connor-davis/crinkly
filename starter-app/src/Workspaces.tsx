import { Label } from './components/ui/label'
import { Choice } from './components/Choice'
import { Checkbox } from './components/ui/checkbox'
import { Input } from './components/ui/input'
import { Card } from './components/ui/card'
import { Alert } from './components/ui/alert'
import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  ChevronRight,
  Clock3,
  LockKeyhole,
  type LucideIcon,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { Registration } from './Registration'
import { calendar, confirmationDeadline } from './domain/calendar'
import { allocate, nextReserve, type Entry } from './domain/draw'
import type { Match } from './model'
import './workspaces.css'

const demoCalendar = calendar('2027-02-08')
const formatter = new Intl.DateTimeFormat('en-ZA', {
  timeZone: 'Africa/Johannesburg',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const localDate = (value: number) => formatter.format(value)
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
const isQualifier = (match: Match) => /^Q[1-8]$/.test(match.id)
const raceTo = (match: Match) => (match.id === 'Final' ? 4 : 3)
const arrival = (match: Match) =>
  match.day === 'Friday' ? '17:00' : match.time === '17:00' ? '17:30' : '19:00'

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="ws-panel gap-0 shadow-none">
      <h2>{title}</h2>
      {children}
    </Card>
  )
}

function Note({
  children,
  icon: Icon = LockKeyhole,
}: {
  children: ReactNode
  icon?: LucideIcon
}) {
  return (
    <Alert role="note" className="ws-note">
      <Icon size={17} aria-hidden="true" />
      <div>{children}</div>
    </Alert>
  )
}

function Draft() {
  return (
    <Note>
      <strong>Uncommitted draft</strong>
      <p>Changes stay on this screen and reset when you leave.</p>
    </Note>
  )
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="ws-facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function FixturePage({ matches }: { matches: Match[] }) {
  const [day, setDay] = useState('Friday')
  const [expanded, setExpanded] = useState('')
  const visible = matches.filter((match) => match.day === day)
  return (
    <div className="ws-split">
      <Panel title="Match schedule">
        <div className="ws-days" role="group" aria-label="Fixture day">
          {days.map((item) => (
            <Button
              variant="plain"
              key={item}
              type="button"
              aria-label={item}
              aria-pressed={item === day}
              onClick={() => {
                setDay(item)
                setExpanded('')
              }}
            >
              {item.slice(0, 3)}
            </Button>
          ))}
        </div>
        {visible.length ? (
          <div className="ws-fixtures">
            {visible.map((match) => (
              <div key={match.id}>
                <Button
                  variant="plain"
                  className="ws-fixture"
                  type="button"
                  aria-expanded={expanded === match.id}
                  onClick={() =>
                    setExpanded(expanded === match.id ? '' : match.id)
                  }
                >
                  <span>
                    <strong>{match.time}</strong>
                    <small>{match.id}</small>
                  </span>
                  <span>
                    <strong>{match.a}</strong>
                    <strong>{match.b}</strong>
                  </span>
                  {match.status !== 'Scheduled' && (
                    <span className="ws-fixture-score">
                      <strong>{match.x}</strong>
                      <strong>{match.y}</strong>
                    </span>
                  )}
                  <span
                    className={
                      match.status === 'Provisional' ? 'ws-provisional' : ''
                    }
                  >
                    {match.status}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Button>
                {expanded === match.id && (
                  <div className="ws-fixture-detail">
                    <p>
                      Table 1 · Best of {raceTo(match) * 2 - 1} · Check in by{' '}
                      {arrival(match)}
                    </p>
                    {match.status === 'Approved' && match.x !== match.y && (
                      <p>{match.x > match.y ? match.a : match.b} advances.</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p>No fixtures available for {day}.</p>
        )}
      </Panel>
      <Panel title="Arrival rules">
        <Facts
          items={[
            [
              'Monday to Thursday',
              '30 minutes of grace from the scheduled start',
            ],
            ['Friday', 'All eight winners check in at 17:00. No grace period.'],
            ['Single absence', 'The present opponent advances 0–0.'],
            ['Double absence', 'The slot stays vacant for organiser review.'],
          ]}
        />
      </Panel>
    </div>
  )
}

function FixtureField({
  matches,
  value,
  onChange,
  label = 'Fixture',
}: {
  matches: Match[]
  value: string
  onChange: (id: string) => void
  label?: string
}) {
  return (
    <Label className="ws-field">
      <span>{label}</span>
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={[
          { value: '', label: 'Choose a fixture' },
          ...matches.map((m) => ({
            value: m.id,
            label:
              m.id + ' · ' + m.day + ' ' + m.time + ' · ' + m.a + ' / ' + m.b,
          })),
        ]}
      />
    </Label>
  )
}

function Check({
  children,
  checked,
  onChange,
}: {
  children: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <Label className="ws-check">
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <span>{children}</span>
    </Label>
  )
}

function SwapPlanner({ matches }: { matches: Match[] }) {
  const qualifiers = matches.filter(isQualifier)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const first = qualifiers.find((match) => match.id === from)
  const second = qualifiers.find((match) => match.id === to)
  return (
    <div className="ws-split">
      <Panel title="Compare qualifying slots">
        <FixtureField
          matches={qualifiers}
          value={from}
          onChange={(id) => {
            setFrom(id)
            if (id === to) setTo('')
          }}
          label="Current fixture"
        />
        <FixtureField
          matches={qualifiers.filter((match) => match.id !== from)}
          value={to}
          onChange={setTo}
          label="Proposed fixture"
        />
        {first && second && (
          <SwapDetails
            key={first.id + '/' + second.id}
            first={first}
            second={second}
          />
        )}
      </Panel>
      <Panel title="Swap window">
        <Facts
          items={[
            ['Demo swap deadline', localDate(demoCalendar.swapDeadline)],
            ['Demo final lock', localDate(demoCalendar.lock)],
            ['Group start', '17:00 for both qualifier slots on the same day'],
          ]}
        />
        <p>
          Each player consents to the exact proposal. The organiser checks both
          groups are still open and that neither fixture has a result.
        </p>
        <Note>
          Emergency changes need a reason and organiser review before either
          group starts.
        </Note>
      </Panel>
    </div>
  )
}

function SwapDetails({ first, second }: { first: Match; second: Match }) {
  const [firstSeat, setFirstSeat] = useState('a')
  const [secondSeat, setSecondSeat] = useState('a')
  const [canMove, setCanMove] = useState([false, false])
  const firstPlayer = firstSeat === 'a' ? first.a : first.b
  const secondPlayer = secondSeat === 'a' ? second.a : second.b
  const blocked = first.status !== 'Scheduled' || second.status !== 'Scheduled'
  return (
    <>
      <div className="ws-pair">
        <Label className="ws-field">
          <span>Player in {first.id}</span>
          <Choice
            label={'Player in ' + first.id}
            value={firstSeat}
            onChange={(v) => {
              setFirstSeat(v)
              setCanMove([false, canMove[1]])
            }}
            options={[
              { value: 'a', label: first.a },
              { value: 'b', label: first.b },
            ]}
          />
        </Label>
        <Label className="ws-field">
          <span>Player in {second.id}</span>
          <Choice
            label={'Player in ' + second.id}
            value={secondSeat}
            onChange={(v) => {
              setSecondSeat(v)
              setCanMove([canMove[0], false])
            }}
            options={[
              { value: 'a', label: second.a },
              { value: 'b', label: second.b },
            ]}
          />
        </Label>
      </div>
      <Check
        checked={canMove[0]}
        onChange={(checked) => setCanMove([checked, canMove[1]])}
      >
        {firstPlayer} can play {second.day} at {second.time}
      </Check>
      <Check
        checked={canMove[1]}
        onChange={(checked) => setCanMove([canMove[0], checked])}
      >
        {secondPlayer} can play {first.day} at {first.time}
      </Check>
      <div className="ws-result" role="status">
        <strong>
          {blocked
            ? 'Swap blocked by match status'
            : canMove.every(Boolean)
              ? 'Available for both proposed slots'
              : 'Availability check pending'}
        </strong>
        <p>
          {blocked
            ? 'Both fixtures must be scheduled and have no recorded result.'
            : 'Verified consent and organiser approval are required before any fixture changes.'}
        </p>
      </div>
    </>
  )
}

function MatchTool({
  matches,
  title,
  children,
}: {
  matches: Match[]
  title: string
  children: (match: Match) => ReactNode
}) {
  const [id, setId] = useState('')
  const [opened, setOpened] = useState<string[]>([])
  const match = matches.find((item) => item.id === id)
  return (
    <Panel title={title}>
      <FixtureField
        matches={matches}
        value={match?.id ?? ''}
        onChange={(value) => {
          setId(value)
          if (value && !opened.includes(value)) setOpened([...opened, value])
        }}
      />
      {matches
        .filter((item) => opened.includes(item.id))
        .map((item) => (
          <div className="ws-tool" key={item.id} hidden={item.id !== id}>
            {children(item)}
          </div>
        ))}
      {matches.length === 0 && <p>Fixtures are currently unavailable.</p>}
    </Panel>
  )
}

const checkInOptions = [
  { value: '', label: 'Awaiting check-in' },
  { value: 'present', label: 'Present by deadline' },
  { value: 'absent', label: 'Absent at deadline' },
]

function AttendanceSheet({ match }: { match: Match }) {
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const outcome =
    !left || !right
      ? 'Check-in incomplete'
      : left === right
        ? left === 'present'
          ? 'Both players present'
          : 'Vacant slot · organiser review'
        : (left === 'present' ? match.a : match.b) + ' advances 0–0'
  return (
    <>
      <Facts
        items={[
          ['Check-in by', arrival(match)],
          ['Grace period', match.day === 'Friday' ? 'None' : '30 minutes'],
        ]}
      />
      <div className="ws-pair">
        <OptionField
          label={match.a}
          value={left}
          onChange={setLeft}
          options={checkInOptions}
        />
        <OptionField
          label={match.b}
          value={right}
          onChange={setRight}
          options={checkInOptions}
        />
      </div>
      <div className="ws-result" role="status">
        <strong>{outcome}</strong>
        <p>Local preview based on the arrival statuses above.</p>
      </div>
    </>
  )
}

function Attendance({ matches }: { matches: Match[] }) {
  return (
    <div className="ws-split">
      <MatchTool
        title="Check-in sheet"
        matches={matches.filter(
          (match) => isQualifier(match) || /^QF[1-4]$/.test(match.id),
        )}
      >
        {(match) => <AttendanceSheet match={match} />}
      </MatchTool>
      <Panel title="At the deadline">
        <Facts
          items={[
            ['One player present', 'Present player advances 0–0'],
            ['Both absent', 'Keep the slot vacant for organiser review'],
            ['Friday replacements', 'None'],
          ]}
        />
        <Note icon={Clock3}>
          Check in all eight Friday players by 17:00. Use the quarter-final
          fixtures to find their scheduled pairings.
        </Note>
      </Panel>
    </div>
  )
}

type Option = { value: string; label: string }
function OptionField({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly Option[]
  onChange: (value: string) => void
}) {
  return (
    <Label className="ws-field">
      <span>{label}</span>
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={options}
      />
    </Label>
  )
}

const abnormalReasons = [
  { value: '', label: 'Choose a reason' },
  { value: 'time', label: 'Time limit decision' },
  { value: 'concession', label: 'Concession' },
  { value: 'official', label: 'Other official ruling' },
]
const margins = Array.from({ length: 8 }, (_, value) => ({
  value: String(value),
  label: String(value),
}))
type Frame =
  { winner: 'a' | 'b'; margin: number } | { winner: 'a' | 'b'; reason: string }
function ScoreSheet({ match }: { match: Match }) {
  const [frames, setFrames] = useState<Frame[]>([])
  const [winner, setWinner] = useState('')
  const [kind, setKind] = useState('normal')
  const [margin, setMargin] = useState('0')
  const [reason, setReason] = useState('')
  const x = frames.filter((frame) => frame.winner === 'a').length
  const y = frames.length - x
  const target = raceTo(match)
  const complete = x === target || y === target
  const player = (side: 'a' | 'b') => (side === 'a' ? match.a : match.b)
  return (
    <>
      <div className="ws-score">
        <span>{match.a}</span>
        <strong>{x}</strong>
        <span className="ws-score-divider" aria-hidden="true">
          –
        </span>
        <strong>{y}</strong>
        <span>{match.b}</span>
      </div>
      <p className="ws-score-caption" role="status">
        {complete
          ? player(x === target ? 'a' : 'b') + ' wins the draft result'
          : 'Draft tally · First to ' + target}
      </p>
      {frames.length > 0 && (
        <ol className="ws-frames" aria-label="Draft frames">
          {frames.map((frame, index) => (
            <li key={index}>
              <span>{player(frame.winner)}</span>
              <small>
                {'margin' in frame
                  ? 'Margin ' + frame.margin
                  : abnormalReasons.find(
                      (option) => option.value === frame.reason,
                    )?.label}
              </small>
            </li>
          ))}
        </ol>
      )}
      {!complete && (
        <div className="ws-form" role="group" aria-label="Draft frame">
          <OptionField
            label="Frame winner"
            value={winner}
            onChange={setWinner}
            options={[
              { value: '', label: 'Choose winner' },
              { value: 'a', label: match.a },
              { value: 'b', label: match.b },
            ]}
          />
          <div className="ws-pair">
            <OptionField
              label="Frame type"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'normal', label: 'Normal frame' },
                { value: 'abnormal', label: 'Abnormal frame' },
              ]}
            />
            {kind === 'normal' ? (
              <OptionField
                label="Balls remaining"
                value={margin}
                onChange={setMargin}
                options={margins}
              />
            ) : (
              <OptionField
                label="Reason"
                value={reason}
                onChange={setReason}
                options={abnormalReasons}
              />
            )}
          </div>
          <Button
            type="button"
            disabled={!winner || (kind === 'abnormal' && !reason)}
            onClick={() => {
              if (winner !== 'a' && winner !== 'b') return
              if (kind === 'abnormal' && !reason) return
              setFrames([
                ...frames,
                kind === 'normal'
                  ? { winner, margin: Number(margin) }
                  : { winner, reason },
              ])
              setWinner('')
              setMargin('0')
              setReason('')
            }}
          >
            Add draft frame
          </Button>
        </div>
      )}
      {frames.length > 0 && (
        <Button
          className="ws-undo"
          type="button"
          variant="outline"
          onClick={() => setFrames(frames.slice(0, -1))}
        >
          Undo last frame
        </Button>
      )}
    </>
  )
}

function Scoring({ matches }: { matches: Match[] }) {
  return (
    <div className="ws-split">
      <MatchTool title="Match sheet" matches={matches}>
        {(match) => <ScoreSheet match={match} />}
      </MatchTool>
      <Panel title="Frame rules">
        <Facts
          items={[
            ['Qualifier, quarter-final, semi-final', 'First to three'],
            ['Final', 'First to four'],
            ['Normal frame', 'Record winner and 0–7 balls remaining'],
            ['Abnormal frame', 'Record winner and reason. Leave margin blank.'],
          ]}
        />
        <p>
          Confirm the score verbally with both players. Abnormal frames count
          toward the result and are skipped during rating replay.
        </p>
      </Panel>
    </div>
  )
}

function IncidentSheet() {
  const [kind, setKind] = useState('clock')
  const [clock, setClock] = useState('tied')
  const [reason, setReason] = useState('')
  return (
    <>
      <OptionField
        label="Incident type"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'clock', label: 'Tied clocks' },
          { value: 'leader', label: 'Clock leader at the time limit' },
          { value: 'abnormal', label: 'Abnormal frame' },
          { value: 'interruption', label: 'Unresolved interruption' },
        ]}
      />
      {kind === 'clock' && (
        <OptionField
          label="Lag outcome"
          value={clock}
          onChange={setClock}
          options={[
            { value: 'tied', label: 'Five-minute lag pending' },
            { value: 'resolved', label: 'Resolved within the lag' },
            { value: 'expired', label: 'Still unresolved after five minutes' },
          ]}
        />
      )}
      {kind === 'abnormal' && (
        <OptionField
          label="Reason for the frame ruling"
          value={reason}
          onChange={setReason}
          options={abnormalReasons}
        />
      )}
      <div className="ws-result" role="status">
        <strong>
          {kind === 'interruption' || (kind === 'clock' && clock === 'expired')
            ? 'Suspend for organiser review'
            : kind === 'abnormal'
              ? 'Abnormal frame ruling'
              : kind === 'clock' && clock === 'tied'
                ? 'Apply the five-minute lag'
                : 'Record the official ruling'}
        </strong>
        <p>
          {kind === 'abnormal'
            ? 'Record the official winner and reason on the match sheet. Skip margin and rating changes.'
            : kind === 'leader'
              ? 'Use the official match clock to identify the winner.'
              : kind === 'clock'
                ? 'Run the lag without adding a frame.'
                : 'Keep the match suspended until the incident is resolved.'}
        </p>
      </div>
    </>
  )
}

function Incidents({ matches }: { matches: Match[] }) {
  return (
    <div className="ws-split">
      <MatchTool title="Incident worksheet" matches={matches}>
        {() => <IncidentSheet />}
      </MatchTool>
      <Panel title="Handling rulings">
        <Facts
          items={[
            ['Tied clocks', 'Allow five minutes of lag'],
            ['Still unresolved', 'Suspend the match'],
            ['Abnormal frame', 'Winner and reason required'],
          ]}
        />
        <Note>Keep supporting evidence with authorised staff.</Note>
        <Button asChild variant="outline" className="ws-related">
          <Link to="/staff/scoring">
            Open scoring <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </Panel>
    </div>
  )
}

function simulateDraw(restricted: boolean) {
  const slots = Array.from({ length: restricted ? 7 : 8 }, (_, index) => index)
  const entries: Entry[] = Array.from({ length: 20 }, (_, index) => ({
    id: 'entry-' + String(index + 1).padStart(2, '0'),
    player: 'Entrant ' + (index + 1),
    receivedAt:
      (index < 4 ? demoCalendar.priorityOpen : demoCalendar.publicOpen) +
      index * 60_000,
    friday: true,
    available: index < 16 ? slots : [index - 16],
    preferred:
      index < 16
        ? Math.min(Math.floor(index / 2), slots.length - 1)
        : index - 16,
  }))
  const prior = new Set(entries.slice(0, 4).map((entry) => entry.player))
  return allocate(demoCalendar, entries, prior, new Map(), [])
}

function Draw() {
  const [restricted, setRestricted] = useState(false)
  const [result, setResult] = useState<ReturnType<typeof simulateDraw>>()
  return (
    <div className="ws-split">
      <Panel title="Allocation preview">
        <p>
          Try 20 synthetic entries for 16 seats, including four eligible
          returning reserves.
        </p>
        <Check
          checked={restricted}
          onChange={(checked) => {
            setRestricted(checked)
            setResult(undefined)
          }}
        >
          Leave Q8 without compatible entrants
        </Check>
        <Button
          type="button"
          onClick={() => setResult(simulateDraw(restricted))}
        >
          Run sample allocation
        </Button>
        {result && (
          <div className="ws-tool">
            <div role="status" className="ws-result">
              <strong>
                {result.complete
                  ? 'Complete sample draw'
                  : 'Incomplete sample draw'}
              </strong>
              <p>
                {result.seats.filter(Boolean).length} of 16 seats filled ·{' '}
                {result.waiting.length} waiting · Unpublished
              </p>
            </div>
            <ul className="ws-preview-list">
              {demoCalendar.qualifiers.map((qualifier, index) => (
                <li key={qualifier.id}>
                  <strong>{qualifier.id}</strong>
                  <span>
                    {result.seats[index * 2]?.player ?? 'Vacant'} /{' '}
                    {result.seats[index * 2 + 1]?.player ?? 'Vacant'}
                  </span>
                </li>
              ))}
            </ul>
            <ReserveOffer waiting={result.waiting} />
          </div>
        )}
      </Panel>
      <Panel title="Draw checks">
        <Facts
          items={[
            [
              'Entry order',
              'Eligible returning reserves first, then new claim timestamp, then submission ID',
            ],
            [
              'Availability',
              'At least one eligible qualifier slot and mandatory Friday check-in',
            ],
            [
              'Opponent balance',
              'Apply after allocation priority and availability',
            ],
            [
              'Release',
              localDate(demoCalendar.release) + ' with organiser approval',
            ],
          ]}
        />
        <Note>
          Incomplete fields require an adjusted draw and owner approval. A
          missing approval keeps the draw unpublished.
        </Note>
      </Panel>
    </div>
  )
}

const sampleOfferTimes = [
  { value: String(demoCalendar.release), label: 'Friday 12:00' },
  {
    value: String(demoCalendar.release + 30 * 3_600_000),
    label: 'Saturday 18:00',
  },
  {
    value: String(demoCalendar.swapDeadline - 2 * 3_600_000),
    label: 'Sunday 16:00',
  },
]
function ReserveOffer({ waiting }: { waiting: Entry[] }) {
  const [slot, setSlot] = useState('0')
  const [offeredAt, setOfferedAt] = useState(sampleOfferTimes[0].value)
  const reserve = nextReserve(waiting, Number(slot))
  return (
    <section className="ws-tool">
      <h3>Reserve offer calculator</h3>
      <div className="ws-pair">
        <OptionField
          label="Seat to reoffer"
          options={demoCalendar.qualifiers.map((q, index) => ({
            value: String(index),
            label: q.id,
          }))}
          value={slot}
          onChange={setSlot}
        />
        <OptionField
          label="Example offer time"
          options={sampleOfferTimes}
          value={offeredAt}
          onChange={setOfferedAt}
        />
      </div>
      <div className="ws-result" role="status">
        <strong>
          {reserve
            ? reserve.player + ' is next eligible'
            : 'No eligible reserve in this sample'}
        </strong>
        {reserve && (
          <p>
            Confirm by{' '}
            {localDate(confirmationDeadline(demoCalendar, Number(offeredAt)))}
          </p>
        )}
      </div>
      <p>
        Offers expire after 24 hours or at Sunday 18:00, whichever comes first.
        Reoffer an expired seat to the next eligible reserve.
      </p>
    </section>
  )
}

const feeCases = [
  {
    value: 'replacement',
    label: 'Replaced withdrawal',
    result: 'Refund eligible',
  },
  {
    value: 'cancelled',
    label: 'Cancellation before play',
    result: 'Refund eligible',
  },
  { value: 'retained', label: 'Other confirmed fee', result: 'Retain the fee' },
  {
    value: 'exception',
    label: 'Exception or disputed payment',
    result: 'Manual review required',
  },
]
const rand = new Intl.NumberFormat('en-ZA', {
  style: 'currency',
  currency: 'ZAR',
  maximumFractionDigits: 2,
})
function Payments() {
  const [scenario, setScenario] = useState('replacement')
  const [amount, setAmount] = useState('100')
  const rule = feeCases.find((item) => item.value === scenario)
  const fee = Number(amount.replace(',', '.'))
  const validAmount = /^\d{1,7}([.,]\d{1,2})?$/.test(amount) && fee > 0
  return (
    <div className="ws-split">
      <Panel title="Refund calculator">
        <OptionField
          label="Fee scenario"
          value={scenario}
          onChange={setScenario}
          options={feeCases}
        />
        <Label className="ws-field">
          <span>Example fee (ZAR)</span>
          <Input
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Label>
        <div className="ws-result" role="status">
          <strong>{rule?.result}</strong>
          <p>
            {!validAmount
              ? 'Enter a positive amount with up to two decimal places.'
              : scenario === 'exception'
                ? 'Resolve the exception before deciding on a refund.'
                : 'Example refund ' +
                  rand.format(scenario === 'retained' ? 0 : fee)}
          </p>
        </div>
      </Panel>
      <Panel title="Reconciliation">
        <Facts
          items={[
            ['Refund', 'Replaced withdrawal or cancellation before play'],
            ['Retain', 'Other confirmed fees'],
            ['Exception', 'Manual organiser review'],
          ]}
        />
        <p>
          Check the committed receipt and event balance before retrying a
          payment. Refunds and payouts require manual handling.
        </p>
        <Button asChild variant="outline" className="ws-related">
          <Link to="/organiser/audit">
            Open audit checks <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
      </Panel>
    </div>
  )
}

const reviewCases = [
  {
    value: 'draw',
    label: 'Draw release',
    checks: [
      'Full field or owner-approved adjusted draw',
      'Allocation recomputed against the current entries',
      'Approval matches the current draw revision',
      'Release time reached and prior publication checked',
    ],
  },
  {
    value: 'swap',
    label: 'Qualifier swap',
    checks: [
      'Both players available at the proposed times',
      'Each player’s consent bound to this proposal revision',
      'Neither group started and neither fixture has a result',
      'Ordinary window open or emergency reason documented',
      'Payment ownership preserved',
    ],
  },
  {
    value: 'absence',
    label: 'Double absence',
    checks: [
      'Both absences verified after the arrival deadline',
      'Slot remains vacant while under review',
      'Friday roster checked for the no-replacement rule',
    ],
  },
  {
    value: 'result',
    label: 'Interrupted or abnormal result',
    checks: [
      'Official ruling verified against the score sheet',
      'Abnormal winner and reason captured',
      'Margin and rating change omitted for abnormal frames',
    ],
  },
  {
    value: 'fee',
    label: 'Fee exception',
    checks: [
      'Original payment and receipt reconciled',
      'Replacement or pre-play cancellation verified where applicable',
      'Manual decision and supporting records available to authorised reviewers',
    ],
  },
] as const

function Checklist({
  items,
  value,
  onChange,
}: {
  items: readonly string[]
  value: string[]
  onChange: (items: string[]) => void
}) {
  return (
    <div className="ws-checklist">
      {items.map((item) => (
        <Check
          key={item}
          checked={value.includes(item)}
          onChange={(checked) =>
            onChange(
              checked
                ? [...value, item]
                : value.filter((previous) => previous !== item),
            )
          }
        >
          {item}
        </Check>
      ))}
    </div>
  )
}

function Review() {
  const [scenario, setScenario] = useState('draw')
  const [checked, setChecked] = useState<string[]>([])
  const current =
    reviewCases.find((item) => item.value === scenario) ?? reviewCases[0]
  return (
    <div className="ws-split">
      <Panel title="Review worksheet">
        <OptionField
          label="Decision type"
          value={scenario}
          onChange={(value) => {
            setScenario(value)
            setChecked([])
          }}
          options={reviewCases}
        />
        <Checklist
          items={current.checks}
          value={checked}
          onChange={setChecked}
        />
        <div className="ws-result" role="status">
          <strong>
            {checked.length} of {current.checks.length} checks marked
          </strong>
          <p>Decision status remains pending verification.</p>
        </div>
      </Panel>
      <Panel title="Decision authority">
        <p>
          Confirm times from the trusted clock. Resolve disputed evidence
          through the authorised review process and bind decisions to the
          current revision.
        </p>
        <Note>
          Approval and publication require separate authorised actions.
        </Note>
      </Panel>
    </div>
  )
}

type SampleFrame = { winner: 'a' | 'b'; margin: number | null }
type SampleChanges = (frames: SampleFrame[]) => {
  first: number
  second: number
  deltas: number[]
}
// The public build can rehearse which frames qualify without shipping a private calculator.
const sampleChanges = import.meta.env.DEV
  ? Object.values(
      import.meta.glob<SampleChanges>('./domain/replay.local.ts', {
        eager: true,
        import: 'sampleChanges',
      }),
    )[0]
  : undefined
function Ratings() {
  const [frames, setFrames] = useState<SampleFrame[]>([])
  const [winner, setWinner] = useState<'a' | 'b'>('a')
  const [margin, setMargin] = useState('0')
  const changes = sampleChanges?.(frames)
  const movement = (delta: number) =>
    (delta >= 0 ? '+' : '−') + Math.abs(delta).toFixed(2)
  return (
    <div className="ws-split">
      <Panel title="Synthetic frame replay">
        {changes ? (
          <div className="ws-rating" role="status">
            <div>
              <span>Sample A</span>
              <strong>{movement(changes.first)}</strong>
            </div>
            <div>
              <span>Sample B</span>
              <strong>{movement(changes.second)}</strong>
            </div>
          </div>
        ) : (
          <p role="status">
            {frames.filter((f) => f.margin !== null).length} eligible ·{' '}
            {frames.filter((f) => f.margin === null).length} excluded
          </p>
        )}
        <div className="ws-form" role="group" aria-label="Sample frame">
          <div className="ws-pair">
            <OptionField
              label="Frame winner"
              value={winner}
              onChange={(value) => setWinner(value === 'b' ? 'b' : 'a')}
              options={[
                { value: 'a', label: 'Sample A' },
                { value: 'b', label: 'Sample B' },
              ]}
            />
            <OptionField
              label="Balls remaining"
              value={margin}
              onChange={setMargin}
              options={[
                ...margins,
                { value: 'abnormal', label: 'Abnormal frame' },
              ]}
            />
          </div>
          <div className="ws-buttons">
            <Button
              type="button"
              onClick={() =>
                setFrames([
                  ...frames,
                  {
                    winner,
                    margin: margin === 'abnormal' ? null : Number(margin),
                  },
                ])
              }
            >
              Replay sample frame
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFrames([])}
              disabled={!frames.length}
            >
              Reset replay
            </Button>
          </div>
        </div>
        {frames.length > 0 && (
          <ol className="ws-frames" aria-label="Synthetic rating replay">
            {frames.map((frame, index) => (
              <li key={index}>
                <span>Sample {frame.winner.toUpperCase()} wins</span>
                <small>
                  {frame.margin === null
                    ? 'Abnormal · 0.00 movement'
                    : changes
                      ? '+' +
                        changes.deltas[index].toFixed(2) +
                        ' winner movement'
                      : 'Eligible for private replay'}
                </small>
              </li>
            ))}
          </ol>
        )}
      </Panel>
      <Panel title="Replay rules">
        <Facts
          items={[
            [
              'Sequence',
              'Competition chronology, fixture order, then frame number',
            ],
            [
              'Normal frame',
              'Use both pre-frame ratings and apply opposite changes',
            ],
            ['Abnormal frame', 'Zero movement'],
          ]}
        />
        <p>
          Keep full precision until display and verify the result with an
          independent replay.
        </p>
        <Note>
          Only synthetic values are shown here. Actual ratings are private.
        </Note>
      </Panel>
    </div>
  )
}

const auditCases = [
  {
    value: 'result',
    label: 'Result and bracket',
    checks: [
      'Official result matches the confirmed score sheet',
      'Correct winner and bracket destination',
      'One recorded transition for the idempotency key',
      'Public projection contains only approved public fields',
    ],
  },
  {
    value: 'draw',
    label: 'Draw publication',
    checks: [
      'Committed fixtures match the approved revision',
      'All fixture and reserve counts reconcile',
      'One recorded transition for the idempotency key',
      'Public projection excludes intake and approval records',
    ],
  },
  {
    value: 'payment',
    label: 'Payment and balance',
    checks: [
      'Receipt reference reconciles against prior events',
      'One ledger record for the idempotency key',
      'Event balance independently recalculated',
    ],
  },
  {
    value: 'ratings',
    label: 'Rating replay',
    checks: [
      'Verified results replayed independently in chronological order',
      'Changes are equal and opposite in every eligible frame',
      'All abnormal frames leave ratings unchanged',
    ],
  },
] as const
function Audit() {
  const [scenario, setScenario] = useState('result')
  const [checks, setChecks] = useState<string[]>([])
  const [outcome, setOutcome] = useState('pending')
  const current =
    auditCases.find((item) => item.value === scenario) ?? auditCases[0]
  return (
    <div className="ws-split">
      <Panel title="Post-commit worksheet">
        <OptionField
          label="Check type"
          value={scenario}
          onChange={(value) => {
            setScenario(value)
            setChecks([])
            setOutcome('pending')
          }}
          options={auditCases}
        />
        <Checklist items={current.checks} value={checks} onChange={setChecks} />
        <OptionField
          label="Independent read"
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: 'pending', label: 'Unknown or pending' },
            { value: 'match', label: 'Matches expected state' },
            { value: 'mismatch', label: 'Discrepancy found' },
          ]}
        />
        <div className="ws-result" role="status">
          <strong>
            {outcome === 'mismatch'
              ? 'Discrepancy needs review'
              : outcome === 'match' && checks.length === current.checks.length
                ? 'Worksheet complete'
                : 'Pending verification'}
          </strong>
          <p>
            {checks.length} of {current.checks.length} checks marked in this
            draft.
          </p>
        </div>
      </Panel>
      <Panel title="Audit procedure">
        <p>
          Read committed state independently after the operation. Check the
          server timestamp, authorised actor, transition and idempotency key
          against the expected state.
        </p>
        <Note>
          When the outcome is unknown, verify the original operation before
          retrying. Keep audit records private.
        </Note>
      </Panel>
    </div>
  )
}

type WorkspaceProps = {
  path: string
  uid: string
  matches: Match[]
}
function Page({
  title,
  children,
  draft = false,
}: {
  title?: string
  children: ReactNode
  draft?: boolean
}) {
  return (
    <div className="workspace">
      {title && (
        <div className="ws-heading">
          <h2>{title}</h2>
          <p>
            <Clock3 size={15} aria-hidden="true" /> Johannesburg time
          </p>
        </div>
      )}
      {draft && <Draft />}
      {children}
    </div>
  )
}

export function Workspace({ path, uid, matches }: WorkspaceProps) {
  switch (path.replace(/\/$/, '')) {
    case '/player/register':
      return (
        <Page title="Registration">
          <div className="ws-split">
            <section className="ws-panel ws-registration">
              <Registration key={uid} uid={uid} />
            </section>
            <Panel title="Rest-week schedule">
              <Facts
                items={[
                  ['Returning reserves', 'Monday 12:00 to Tuesday 20:00'],
                  ['Public registration', 'Wednesday 12:00 to Thursday 20:00'],
                  ['Approved draw release', 'Friday 12:00'],
                  ['Ordinary swaps close', 'Sunday 18:00'],
                  ['Final lock', 'Sunday 20:00'],
                ]}
              />
              <p>
                Choose at least one qualifying slot and confirm availability for
                Friday by 17:00.
              </p>
            </Panel>
          </div>
        </Page>
      )
    case '/player/fixtures':
      return (
        <Page title="Fixtures">
          <FixturePage matches={matches} />
        </Page>
      )
    case '/player/swaps':
      return (
        <Page title="Swap planner" draft>
          <SwapPlanner matches={matches} />
        </Page>
      )
    case '/staff/attendance':
      return (
        <Page title="Attendance" draft>
          <Attendance matches={matches} />
        </Page>
      )
    case '/staff/scoring':
      return (
        <Page title="Scoring" draft>
          <Scoring matches={matches} />
        </Page>
      )
    case '/staff/incidents':
      return (
        <Page title="Incidents" draft>
          <Incidents matches={matches} />
        </Page>
      )
    case '/organiser/draw':
      return (
        <Page title="Draw & reserves" draft>
          <Draw />
        </Page>
      )
    case '/organiser/payments':
      return (
        <Page title="Payments" draft>
          <Payments />
        </Page>
      )
    case '/organiser/review':
      return (
        <Page title="Decision review" draft>
          <Review />
        </Page>
      )
    case '/organiser/ratings':
      return (
        <Page title="Rating replay" draft>
          <Ratings />
        </Page>
      )
    case '/organiser/audit':
      return (
        <Page title="Audit checks" draft>
          <Audit />
        </Page>
      )
    default:
      return (
        <Page title="Settings">
          <p>This settings page is unavailable.</p>
        </Page>
      )
  }
}
