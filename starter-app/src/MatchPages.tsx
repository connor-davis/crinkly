import { Week } from './week'
import { useContext } from 'react'
import { Label } from './components/ui/label'
import { Choice } from './components/Choice'
import { Badge } from './components/ui/badge'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  Clock3,
  GitBranch,
  ListFilter,
  Trophy,
  UsersRound,
} from 'lucide-react'
import { Button } from './components/ui/button'
import type { Match } from './model'
import './match-pages.css'

const rounds = ['Qualifier', 'Quarter-final', 'Semi-final', 'Final'] as const

function roundOf(id: string) {
  if (id === 'Final') return 'Final'
  if (id.startsWith('QF')) return 'Quarter-final'
  if (id.startsWith('SF')) return 'Semi-final'
  return 'Qualifier'
}

function formatOf(id: string) {
  return id === 'Final' ? 'Best of 7' : 'Best of 5'
}

function Status({ status }: { status: Match['status'] }) {
  return (
    <Badge variant="outline" className="mp-status" data-status={status}>
      {status}
    </Badge>
  )
}

function Fixture({ match }: { match: Match }) {
  const scored = match.status !== 'Scheduled'
  return (
    <li>
      <Link
        className="mp-fixture"
        to="/matches/$matchId"
        params={{ matchId: match.id }}
      >
        <span className="mp-fixture-time">
          <span className="mp-start">{match.time}</span>
          <span>{match.id}</span>
        </span>
        <span className="mp-fixture-players">
          <span>
            {match.a}
            {scored && <strong>{match.x}</strong>}
          </span>
          <span>
            {match.b}
            {scored && <strong>{match.y}</strong>}
          </span>
        </span>
        <Status status={match.status} />
        <ChevronRight
          className="mp-fixture-arrow"
          size={17}
          aria-hidden="true"
        />
      </Link>
    </li>
  )
}

export function Schedule({ matches }: { matches: Match[] }) {
  const [day, setDay] = useState('all')
  const [round, setRound] = useState('all')
  const { dates, range } = useContext(Week)
  const groups = dates
    .filter((date) => day === 'all' || day === date.day)
    .map((date) => ({
      ...date,
      fixtures: matches
        .filter(
          (match) =>
            match.day === date.day &&
            (round === 'all' || roundOf(match.id) === round),
        )
        .sort(
          (a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id),
        ),
    }))
    .filter((date) => date.fixtures.length > 0)
  const isFiltered = day !== 'all' || round !== 'all'

  return (
    <div className="mp-page">
      <div className="mp-heading">
        <div>
          <p className="mp-kicker">
            <CalendarDays size={16} aria-hidden="true" /> {range}
          </p>
          <h1>Match Schedule</h1>
          <p className="mp-subtitle">Table 1 · Johannesburg time (SAST)</p>
        </div>
        <Button asChild variant="outline">
          <Link to="/bracket">
            <GitBranch aria-hidden="true" /> View bracket
          </Link>
        </Button>
      </div>

      <div className="mp-filters">
        <div
          className="mp-dates"
          role="group"
          aria-label="Filter matches by date"
        >
          <Button
            variant="plain"
            type="button"
            onClick={() => setDay('all')}
            aria-pressed={day === 'all'}
          >
            <span>All dates</span>
            <b>
              {Number(dates[0].date)}–{Number(dates[4].date)}
            </b>
          </Button>
          {dates.map((date) => (
            <Button
              variant="plain"
              type="button"
              key={date.day}
              onClick={() => setDay(date.day)}
              aria-pressed={day === date.day}
              aria-label={`${date.day} ${Number(date.date)} ${date.month}`}
            >
              <span>{date.day.slice(0, 3)}</span>
              <b>{date.date}</b>
            </Button>
          ))}
        </div>
        <Label className="mp-round-filter">
          <ListFilter size={16} aria-hidden="true" />
          <Choice
            label="Filter matches by round"
            value={round}
            onChange={setRound}
            options={[
              { value: 'all', label: 'All rounds' },
              ...rounds.map((name) => ({ value: name, label: name })),
            ]}
          />
        </Label>
      </div>

      {groups.length > 0 ? (
        <div className="mp-schedule">
          {groups.map(({ day: groupDay, date, month, fixtures }) => (
            <section
              className="mp-day"
              key={groupDay}
              aria-labelledby={`mp-day-${date}`}
            >
              <div className="mp-day-heading">
                <h2 id={`mp-day-${date}`}>
                  {groupDay}{' '}
                  <span>
                    {Number(date)} {month}
                  </span>
                </h2>
                <span>
                  {groupDay === 'Friday' ? 'Championship rounds' : 'Qualifiers'}
                </span>
              </div>
              <ul>
                {fixtures.map((match) => (
                  <Fixture key={match.id} match={match} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="mp-empty">
          <p role="status">
            {matches.length
              ? 'No matches for these filters.'
              : 'No fixtures have been published yet.'}
          </p>
          {isFiltered && (
            <Button
              variant="outline"
              onClick={() => {
                setDay('all')
                setRound('all')
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function arrivalDeadline(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return undefined
  const [hour, minute] = time.split(':').map(Number)
  if (hour > 23 || minute > 59) return undefined
  const total = hour * 60 + minute + 30
  return [Math.floor(total / 60) % 24, total % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':')
}

export function MatchDetail({
  matches,
  matchId,
}: {
  matches: Match[]
  matchId: string
}) {
  const { dates } = useContext(Week)
  const match = matches.find((item) => item.id === matchId)
  if (!match) {
    return (
      <div className="mp-page">
        <Link className="mp-back" to="/schedule">
          <ArrowLeft size={16} aria-hidden="true" /> Match schedule
        </Link>
        <div className="mp-heading">
          <h1>Match unavailable</h1>
        </div>
        <div className="mp-empty">
          <p>This match is missing from the published schedule.</p>
        </div>
      </div>
    )
  }

  const round = roundOf(match.id)
  const date = dates.find((date) => date.day === match.day)
  const qualifier = round === 'Qualifier'
  const arrival = qualifier ? arrivalDeadline(match.time) : '17:00'
  const scored = match.status !== 'Scheduled'
  const winner =
    match.status === 'Approved' && match.advance
      ? match[match.advance]
      : match.status === 'Approved' && match.x !== match.y
        ? match.x > match.y
          ? match.a
          : match.b
        : null

  return (
    <div className="mp-page">
      <Link className="mp-back" to="/schedule">
        <ArrowLeft size={16} aria-hidden="true" /> Match schedule
      </Link>
      <div className="mp-heading">
        <div>
          <p className="mp-kicker">
            <Trophy size={16} aria-hidden="true" /> {round}
          </p>
          <h1>
            {match.id === 'Final' ? 'Championship Final' : `Match ${match.id}`}
          </h1>
        </div>
        <Button asChild variant="outline">
          <Link to="/bracket">
            <GitBranch aria-hidden="true" /> View bracket
          </Link>
        </Button>
      </div>

      <section className="mp-scoreboard" aria-label="Match scoreboard">
        <div className="mp-score-top">
          <Status status={match.status} />
          <span>{formatOf(match.id)}</span>
        </div>
        <div className="mp-duel">
          <span className="mp-player">{match.a}</span>
          <div className="mp-tally">
            <span className="sr-only" aria-live="polite">
              {scored ? `Score ${match.x} to ${match.y}` : ''}
            </span>
            <span aria-hidden="true">{scored ? match.x : '–'}</span>
            <span aria-hidden="true" className="mp-tally-divider">
              {scored ? '–' : 'VS'}
            </span>
            <span aria-hidden="true">{scored ? match.y : '–'}</span>
          </div>
          <span className="mp-player">{match.b}</span>
        </div>
        <div className="mp-score-bottom" aria-live="polite">
          {match.status === 'Provisional' && (
            <span>
              <CircleAlert size={16} aria-hidden="true" /> Score awaiting
              approval
            </span>
          )}
          {match.status === 'Scheduled' && (
            <span>
              <Clock3 size={16} aria-hidden="true" /> Awaiting play
            </span>
          )}
          {match.status === 'Approved' && (
            <span>
              <Trophy size={16} aria-hidden="true" />
              {winner
                ? `${winner} ${round === 'Final' ? 'wins the championship' : 'advances'}`
                : 'Approved result'}
            </span>
          )}
        </div>
      </section>

      <section className="mp-match-info" aria-labelledby="mp-match-info">
        <h2 id="mp-match-info">Match information</h2>
        <dl>
          <div>
            <CalendarDays size={19} aria-hidden="true" />
            <dt>Date</dt>
            <dd>
              {match.day}
              {date && `, ${Number(date.date)} ${date.month}`}
            </dd>
          </div>
          <div>
            <Clock3 size={19} aria-hidden="true" />
            <dt>Scheduled start</dt>
            <dd>{match.time} SAST · Table 1</dd>
          </div>
          <div>
            <UsersRound size={19} aria-hidden="true" />
            <dt>Check-in</dt>
            <dd>
              {arrival
                ? `By ${arrival} SAST`
                : '30 minutes after scheduled start'}
              <small>
                {qualifier
                  ? '30-minute arrival grace'
                  : 'All eight qualifier winners · No grace period'}
              </small>
            </dd>
          </div>
        </dl>
        <Link className="mp-text-link" to="/rules">
          Playing rules <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </section>
    </div>
  )
}

const ruleSections = [
  { id: 'format', label: 'Format' },
  { id: 'entry', label: 'Entry and draw' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'timed-play', label: 'Timed play' },
  { id: 'refunds', label: 'Refunds' },
] as const

export function PlayingRules() {
  const { range, restWeek } = useContext(Week)
  return (
    <div className="mp-page mp-rule-page">
      <div className="mp-heading">
        <div>
          <p className="mp-kicker">
            <Trophy size={16} aria-hidden="true" /> Crinkly Waterfall Pool
            Championship
          </p>
          <h1>Playing Rules</h1>
        </div>
        <Button asChild variant="outline">
          <Link to="/schedule">
            <CalendarDays aria-hidden="true" /> Match schedule
          </Link>
        </Button>
      </div>

      <div className="mp-rule-layout">
        <nav className="mp-rule-nav" aria-label="Playing rules sections">
          {ruleSections.map((section) => (
            <a key={section.id} href={`#${section.id}`}>
              {section.label}
              <ChevronRight size={15} aria-hidden="true" />
            </a>
          ))}
        </nav>
        <div className="mp-rule-copy">
          <section id="format">
            <h2>Competition format</h2>
            <p>
              The championship runs every two weeks. Sixteen singles players
              compete in eight single-elimination qualifiers on one table. Two
              qualifiers are played each day from Monday to Thursday, at 17:00
              and 18:30.
            </p>
            <p>
              The eight qualifier winners advance to Friday’s quarter-finals.
              Matches are best of five frames (first to three). The final is
              best of seven (first to four).
            </p>
          </section>
          <section id="entry">
            <h2>Entry and draw</h2>
            <p>
              Enter only if you can attend Friday check-in and at least one
              qualifying slot. The draw assigns seats using availability,
              returning reserve priority and submission time before pairing
              opponents. Eligible returning reserves are ordered by their new
              claim time, with submission ID breaking ties.
            </p>
            <h3>Rest week for {range}</h3>
            <p className="mp-rule-muted">
              All times are Johannesburg time (SAST).
            </p>
            <dl className="mp-rest-week">
              {restWeek.map(([time, event]) => (
                <div key={event}>
                  <dt>{event}</dt>
                  <dd>{time}</dd>
                </div>
              ))}
            </dl>
            <p>
              The draw stays unpublished until approved. Confirm a seat within
              24 hours of the offer or by Sunday at 18:00, whichever comes
              first. An expired offer goes to the next eligible reserve. Both
              players must consent to an ordinary swap before it can be
              approved.
            </p>
          </section>
          <section id="attendance">
            <h2>Check-in and absences</h2>
            <ul>
              <li>
                <strong>Qualifiers.</strong> Check in by 17:30 for a 17:00
                match, or by 19:00 for an 18:30 match.
              </li>
              <li>
                <strong>Friday.</strong> All eight winners check in by 17:00.
                There is no grace period and there are no replacements.
              </li>
              <li>
                <strong>One player present.</strong> The player who checks in
                advances with a 0–0 result.
              </li>
              <li>
                <strong>Both players absent.</strong> The slot stays vacant for
                organiser review.
              </li>
            </ul>
          </section>
          <section id="timed-play">
            <h2>Timed play and exceptions</h2>
            <p>
              When match time expires, the player leading on frames wins. A tie
              goes to a five-minute lag for the match, with no additional frame
              awarded. If the lag fails to resolve the tie, the match is
              suspended.
            </p>
            <p>
              For an abnormal frame, the official records the frame winner and
              the reason. No margin is recorded for that frame. Friday play ends
              at 22:40 and the venue closes at 23:00.
            </p>
          </section>
          <section id="refunds">
            <h2>Withdrawals and refunds</h2>
            <p>
              A withdrawal is refunded if the seat is filled by a replacement. A
              cancellation before play is refunded. Other confirmed fees are
              retained. Any exception goes to manual review.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
