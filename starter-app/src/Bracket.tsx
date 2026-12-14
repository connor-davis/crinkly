import { Button } from './components/ui/button'
import { useState, useRef } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Medal,
  Trophy,
} from 'lucide-react'
import { stages, type Match } from './model'
import './bracket.css'
import { ScrollArea } from './components/ui/scroll-area'

const colours = [
  '#eac150',
  '#66a4e7',
  '#e16857',
  '#bb91ef',
  '#ee9950',
  '#63c9a9',
  '#e781ac',
  '#c4c7ce',
]
export function Mark({ name }: { name: string }) {
  const pending = name.endsWith(' winner')
  const color =
    colours[Array.from(name).reduce((n, s) => n + s.charCodeAt(0), 0) % 8]
  return (
    <svg className="playerMark" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="10"
        fill={pending ? 'none' : color}
        stroke={pending ? '#828384' : color}
        strokeDasharray={pending ? '3 3' : undefined}
      />
      {!pending && (
        <>
          <path
            d="M3.3 8.4h17.4M3.3 15.6h17.4"
            stroke="#151515"
            strokeWidth="1.4"
          />
          <circle cx="12" cy="12" r="5.4" fill="#171719" />
          <text
            x="12"
            y="15"
            fill="white"
            fontSize="8.7"
            fontWeight="800"
            textAnchor="middle"
          >
            {name[0]}
          </text>
        </>
      )}
    </svg>
  )
}
export function Bout({ m }: { m: Match }) {
  return (
    <Link
      className={'bout ' + m.status}
      to="/matches/$matchId"
      params={{ matchId: m.id }}
      aria-label={[m.id, m.day, m.time, m.a, m.b, m.status].join(' ')}
    >
      <div className="boutHead">
        <span>
          {m.id} <i>/</i> {m.day.slice(0, 3)} {m.time}
        </span>
        {m.status === 'Provisional' ? (
          <b>Live</b>
        ) : m.status === 'Approved' ? (
          <span>{m.advance ? 'Walkover' : 'FT'}</span>
        ) : null}
      </div>
      {[m.a, m.b].map((name, i) => {
        const won =
          m.status === 'Approved' &&
          (m.advance
            ? m.advance === (i ? 'b' : 'a')
            : i
              ? m.y > m.x
              : m.x > m.y)
        return (
          <div key={i + name} className={'side' + (won ? ' won' : '')}>
            <Mark name={name} />
            <strong>{name}</strong>
            <b key={m.x + '-' + m.y}>
              {m.status === 'Scheduled' ? '–' : i ? m.y : m.x}
            </b>
          </div>
        )
      })}
    </Link>
  )
}
export function Bracket({
  matches,
  full = false,
  tv = false,
}: {
  matches: Match[]
  full?: boolean
  tv?: boolean
}) {
  const [all, setAll] = useState(full)
  const [round, setRound] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  const rounds = stages.slice(all ? 0 : 1)
  function move(i: number) {
    const el = scroll.current
    if (el) {
      const target = el.querySelectorAll<HTMLElement>('.round')[i]
      el.scrollTo({ left: target.offsetLeft, behavior: 'instant' })
    }
    setRound(i)
  }
  return (
    <section
      className={
        'bracket ' + (all ? 'all' : 'friday') + (tv ? ' screenTree' : '')
      }
      data-round={round}
    >
      <div className="treeTitle">
        <h2>{full ? 'Tournament bracket' : 'Championship bracket'}</h2>
        {!tv && (
          <div className="mode" aria-label="Bracket view">
            {['Friday', 'All rounds'].map((label, i) => (
              <Button
                variant="plain"
                type="button"
                key={label}
                aria-pressed={i === Number(all)}
                onClick={() => {
                  setAll(!!i)
                  move(0)
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="roundNav" aria-label="Round navigation">
        <Button
          variant="plain"
          aria-label="Previous round"
          disabled={round === 0}
          onClick={() => move(round - 1)}
        >
          <ChevronLeft />
        </Button>
        {rounds.map(({ name }, i) => (
          <Button
            variant="plain"
            key={name}
            aria-pressed={round === i}
            onClick={() => move(i)}
          >
            {name}
          </Button>
        ))}
        <Button
          variant="plain"
          aria-label="Next round"
          disabled={round === rounds.length - 1}
          onClick={() => move(round + 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      <ScrollArea
        orientation="horizontal"
        className="treeScroll"
        viewportProps={{
          ref: scroll,
          tabIndex: 0,
          'aria-label': 'Tournament bracket, scroll to explore rounds',
          onScroll: (e) => {
            const width =
              e.currentTarget.querySelector<HTMLElement>('.round')?.offsetWidth
            if (width)
              setRound(
                Math.min(
                  rounds.length - 1,
                  Math.round(e.currentTarget.scrollLeft / width),
                ),
              )
          },
        }}
      >
        <div className="tree">
          {rounds.map(({ name, ids }, r) => (
            <div className="round" data-current={r === round} key={name}>
              <h3>
                {r === rounds.length - 1 && <Trophy size={17} />}
                {name}
              </h3>
              {ids.map((id, i) => {
                const m = matches.find((m) => m.id === id)
                return (
                  <div
                    className="node"
                    style={{ '--stage': r, '--row': i } as React.CSSProperties}
                    key={id}
                  >
                    {m ? <Bout m={m} /> : <span>Awaiting draw</span>}
                    {ids.length > 1 && i % 2 === 0 && (
                      <svg
                        className="branch"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M0 0 H50 V100 H0 M50 50 H100"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          vectorEffect="non-scaling-stroke"
                        />
                        {[
                          m,
                          matches.find((other) => other.id === ids[i + 1]),
                        ].map(
                          (source, index) =>
                            source &&
                            source.status !== 'Scheduled' && (
                              <path
                                key={source.id + source.status}
                                className={
                                  source.status === 'Approved'
                                    ? 'drawPath'
                                    : 'livePath'
                                }
                                d={
                                  index
                                    ? 'M0 100 H50 V50 H100'
                                    : 'M0 0 H50 V50 H100'
                                }
                                fill="none"
                                stroke="#c7a24e"
                                strokeWidth="1.8"
                                vectorEffect="non-scaling-stroke"
                                pathLength="1"
                              />
                            ),
                        )}
                      </svg>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </ScrollArea>
      {!full && !tv && (
        <Link className="textLink" to="/bracket">
          Open full bracket <ArrowRight size={15} />
        </Link>
      )}
    </section>
  )
}
export function PrizeChart() {
  return (
    <section className="prize">
      <h2>Projected prizes</h2>
      <div className="prizeData">
        <figure>
          <svg
            viewBox="0 0 120 120"
            role="img"
            aria-label="Full field of 16 players at R100 each. Champion R1,100, runner-up R500."
          >
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="#484b50"
              strokeWidth="8"
              fill="none"
            />
            <circle
              className="arc"
              cx="60"
              cy="60"
              r="52"
              pathLength="1600"
              transform="rotate(-90 60 60)"
              stroke="#e5bc51"
              strokeWidth="8"
              fill="none"
              strokeDasharray="1100 500"
            />
          </svg>
          <figcaption>
            R1,600<small>Full pot</small>
          </figcaption>
        </figure>
        <div className="flex flex-col gap-4">
          <div>
            <span>
              <Trophy size={14} /> Champion
            </span>
            <b>R1,100</b>
          </div>
          <div>
            <span>
              <Medal size={14} /> Runner-up
            </span>
            <b>R500</b>
          </div>
        </div>
      </div>
      <p>Based on 16 retained entries of R100.</p>
    </section>
  )
}
