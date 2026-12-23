// The guided tour: a walkthrough that highlights parts of each page for each role.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Button } from "../components/ui/button";
import type { Role } from "./demo";

// A guided walkthrough. Each step opens a page and highlights the part of the
// screen it describes. A step whose target is hidden shows as a centred card.
type Step = { title: string; body: string; page?: string; target?: string };

// Builds a CSS selector that finds the nav link for a path.
const link = (to: string) => `a[href$="${to}"]`;

// Steps every role sees: the live bracket, schedule and private Alerts.
const shared: Step[] = [
  {
    title: "Live bracket",
    body: "Follow every match and score as it happens. Anyone can open it, even without signing in.",
    target: link("/bracket"),
  },
  {
    title: "Schedule",
    body: "The tournament's published dates and match times, in South African time.",
    target: link("/schedule"),
  },
  {
    title: "Alerts",
    body: "Your private inbox keeps day-before checks, reserve call-ups and refund decisions. Open it from the bell. You can allow phone notifications here too.",
    page: "/alerts",
    target: link("/alerts"),
  },
];

// The tour steps for each role, in the order they are shown.
const steps: Record<Role, Step[]> = {
  player: [
    {
      title: "Welcome to Crinkly",
      body: "This short tour shows where everything is. Check each tournament's places, dates and prizes before entering.",
    },
    {
      title: "Tournaments",
      body: "Every open and upcoming tournament with its dates, entry fee and registration times. The organiser sets the fee; the default is R100. Choose one to view and enter it.",
      page: "/player",
      target: link("/player/tournaments"),
    },
    {
      title: "Registration",
      body: "Choose every time slot you can play, confirm the knockout days and agree to the terms for each entry. You can allow match reminders when you submit. Check the tournament’s registration dates. Entries open at noon and close at 20:00 SAST.",
      page: "/player",
      target: link("/player/register"),
    },
    {
      title: "My entry",
      body: "After the draw your qualifier appears here. Confirm your place in time, or decline so a reserve can play. Bring the published entry fee if you haven’t paid.",
      page: "/player",
      target: link("/player/entry"),
    },
    {
      title: "The day-before check",
      body: "At noon the day before play, tell us if you can come or stand by. If you haven't answered, we'll remind you two hours before the deadline (usually 20:00). For a prepaid qualifier, I can't make it requests a refund for organiser approval. No notice means the bar keeps the fee.",
      page: "/player/entry",
      target: '[data-tour="day-before"]',
    },
    {
      title: "My fixtures",
      body: "Your opponent, match time and live score. The organiser sets the race for each round; qualifiers default to first to two frames.",
      page: "/player",
      target: link("/player/fixtures"),
    },
    {
      title: "Swaps",
      body: "Can’t make your slot? Ask another player to swap before 18:00 the day before play. The organiser approves it.",
      page: "/player",
      target: link("/player/swaps"),
    },
    {
      title: "Receipts and winnings",
      body: "Your fees, refunds, credits and prizes. Only you and the organisers can see them.",
      page: "/player",
      target: link("/player/receipts"),
    },
    ...shared,
    {
      title: "Rules",
      body: "The full rulebook. Qualifiers allow arrival up to 30 minutes after kickoff. Check in by the published start for each knockout round.",
      target: link("/rules"),
    },
    {
      title: "Replay this tour",
      body: "Tap the question mark at any time to see this tour again.",
      target: '[aria-label="Quick tour"]',
    },
  ],
  staff: [
    {
      title: "Welcome to the team",
      body: "Every staff member is on duty every night, so whoever is working can run the table.",
    },
    {
      title: "Match desk",
      body: "One clear next button per match: check in, start, score, then done. Check the score with both players and approve an agreed result. Empty matches settle automatically ten minutes after check-in closes.",
      page: "/staff",
      target: link("/staff/table"),
    },
    {
      title: "Attendance",
      body: "Take the published entry fee and check in with one button, such as Take R150 cash and check in. Use Reserves here for standby arrivals. You can also record advance cash before match night.",
      page: "/staff",
      target: link("/staff/attendance"),
    },
    {
      title: "Scoring",
      body: "Record each frame: the winner and the balls left. Choose a reason for an abnormal finish.",
      page: "/staff",
      target: link("/staff/scoring"),
    },
    {
      title: "Incidents",
      body: "Report a dispute or recording error. An organiser reviews it and can correct an automatic walkover, vacancy or bye.",
      page: "/staff",
      target: link("/staff/incidents"),
    },
    ...shared,
    {
      title: "Rules and handbook",
      body: "The player rules plus your staff handbook.",
      target: link("/rules"),
    },
    {
      title: "Replay this tour",
      body: "Tap the question mark at any time to see this tour again.",
      target: '[aria-label="Quick tour"]',
    },
  ],
  organiser: [
    {
      title: "Set up the competition",
      body: "This tour walks through running Crinkly, from scheduling to crowning a champion.",
    },
    {
      title: "Tournament",
      body: "Choose New tournament or edit an existing event. The first entry locks dates, fees, places and prize splits. You can still change the name and sponsors before play.",
      page: "/organiser",
      target: 'main a[href^="/app/tournaments"]',
    },
    {
      title: "Users and roles",
      body: "Give people Staff or Organiser access. All staff and organisers can run any night.",
      page: "/organiser",
      target: link("/organiser/users"),
    },
    {
      title: "Draw",
      body: "Check the pairings and reserves, then approve the draw. Publish it from noon the day after registration closes.",
      page: "/organiser",
      target: link("/organiser/draw"),
    },
    {
      title: "Payments",
      body: "Check the pot, venue cut, bar total and refund requests. Approve or decline requests here. Sponsor cash and multipliers add to prizes. Series pools roll over until the series ends. Hand over all money yourself.",
      page: "/organiser",
      target: link("/organiser/payments"),
    },
    {
      title: "Review",
      body: "Disputes, incidents, swaps and no-shows waiting for your decision.",
      page: "/organiser",
      target: link("/organiser/review"),
    },
    {
      title: "Ratings",
      body: "Private ratings, replayed from approved results. Only organisers see them. Byes and walkovers change no ratings. Open “How ratings work” for the full guide.",
      page: "/organiser",
      target: link("/organiser/ratings"),
    },
    {
      title: "Audit",
      body: "Every change, who made it and when.",
      page: "/organiser",
      target: link("/organiser/audit"),
    },
    ...shared,
    {
      title: "TV view",
      body: "Put this on the venue TV for a live bracket and scores.",
      target: link("/tv"),
    },
    {
      title: "Replay this tour",
      body: "Tap the question mark at any time to see this tour again.",
      target: '[aria-label="Quick tour"]',
    },
  ],
};

// True when a welcome tour was asked for before the Tour component was mounted.
let pending = false;

// Asks for the tour to open from the start, even if it is not on screen yet.
export function welcome() {
  pending = true;
  window.dispatchEvent(new Event("crinkly-welcome"));
}

// Finds the first element matching the selector that is actually on screen.
function visible(selector?: string) {
  if (!selector) return undefined;
  return [...document.querySelectorAll<HTMLElement>(selector)].find((el) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      getComputedStyle(el).visibility !== "hidden"
    );
  });
}

// The help button and the tour dialog. The button is shown only to signed-in roles.
export function Tour({ role }: { role?: Role }) {
  const [open, setOpen] = useState(false);
  const [step, go] = useState(0);

  // Open the tour when a welcome is requested, now or later.
  useEffect(() => {
    const show = () => {
      if (role) {
        pending = false;
        go(0);
        setOpen(true);
      }
    };
    if (pending) show();
    window.addEventListener("crinkly-welcome", show);
    return () => window.removeEventListener("crinkly-welcome", show);
  }, [role]);

  // The help button, and the dialog when it is open.
  return (
    <>
      {role && (
        <Button
          variant="ghost"
          aria-label="Quick tour"
          title="Quick tour"
          onClick={() => {
            go(0);
            setOpen(true);
          }}
        >
          <CircleHelp />
        </Button>
      )}
      {open &&
        role &&
        createPortal(
          <Walkthrough
            pages={steps[role]}
            step={step}
            go={go}
            close={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

// The tour dialog. It shows one step, moves to that step's page, and highlights its target.
function Walkthrough({
  pages,
  step,
  go,
  close,
}: {
  pages: Step[];
  step: number;
  go: (n: number) => void;
  close: () => void;
}) {
  const { title, body, page, target } = pages[step];
  const path = useLocation({ select: (s) => s.pathname });
  const navigate = useNavigate();
  const [rect, setRect] = useState<DOMRect>();
  const [card, setCard] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  }>();
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Move to the step's page if the user is not already on it.
  useEffect(() => {
    if (page && !path.endsWith(page)) void navigate({ to: page });
  }, [page, path, navigate]);

  // Wait for the page to render the target, then keep the highlight on it.
  useEffect(() => {
    setRect(undefined);
    let element: HTMLElement | undefined;
    let tries = 0;
    let frame = 0;
    const measure = () => {
      if (!element) return;
      if (!element.isConnected) {
        observer.unobserve(element);
        element = undefined;
        setRect(undefined);
        frame = requestAnimationFrame(find);
        return;
      }
      const r = element.getBoundingClientRect();
      if (r.bottom > innerHeight || r.top < 0)
        element.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
      setRect(element.getBoundingClientRect());
    };
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    const find = () => {
      element = visible(target);
      if (element) {
        observer.observe(element);
        element.scrollIntoView({ block: "center", inline: "nearest" });
        measure();
      } else if (target && tries++ < 90) frame = requestAnimationFrame(find);
    };
    find();
    window.visualViewport?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", measure);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [target, path]);

  // Move focus to the step title, so screen readers announce it.
  useEffect(() => heading.current?.focus(), [step]);

  // Close the tour when Escape is pressed.
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [close]);

  // Measure the usable space around the control, including bottom navigation on phones.
  // If text wraps or the phone rotates, the card can shrink and scroll independently.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !rect) return setCard(undefined);
    const height = window.visualViewport?.height ?? innerHeight;
    const { width } = el.getBoundingClientRect();
    const margin = 12,
      gap = 18;
    const left = Math.max(
      margin,
      Math.min(rect.left, innerWidth - width - margin),
    );
    const side = rect.right + gap + width + margin <= innerWidth;
    const above = rect.top - gap - margin;
    const below = height - rect.bottom - gap - margin;
    const maxHeight = side ? height - 2 * margin : Math.max(above, below);
    if (maxHeight < 100) return setCard(undefined);
    const cardHeight = Math.min(el.scrollHeight + 2, maxHeight);
    const top = side
      ? Math.max(margin, Math.min(rect.top, height - margin - cardHeight))
      : below >= above
        ? Math.max(margin, rect.bottom + gap)
        : Math.min(height - margin, rect.top - gap) - cardHeight;
    setCard({ top, left: side ? rect.right + gap : left, maxHeight });
  }, [rect, step]);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [step]);

  // Whether this is the final step, which shows Finish instead of Next.
  const last = step === pages.length - 1;
  const pad = 6;

  return (
    <div className="tourLayer">
      {rect && card ? (
        <div
          className="tourSpot"
          style={{
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
          }}
        />
      ) : (
        <div className="tourShade" />
      )}
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className={"tourCard" + (card ? "" : " centred")}
        style={card}
      >
        <p className="gold">
          Step {step + 1} of {pages.length}
        </p>
        <h2 id="tour-title" ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <p id="tour-body">{body}</p>
        <div className="tourDots" aria-hidden>
          {pages.map((_, i) => (
            <span key={i} className={i === step ? "on" : ""} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {step > 0 && (
            <Button variant="outline" onClick={() => go(step - 1)}>
              Back
            </Button>
          )}
          <Button onClick={() => (last ? close() : go(step + 1))}>
            {last ? "Finish" : "Next"}
          </Button>
          {!last && (
            <Button variant="ghost" onClick={close}>
              Skip tour
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
