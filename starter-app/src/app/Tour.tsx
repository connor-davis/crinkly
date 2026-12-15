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

// Steps every role sees: the live bracket and the schedule.
const shared: Step[] = [
  {
    title: "Live bracket",
    body: "Follow every match and score as it happens. Anyone can open it, even without signing in.",
    target: link("/bracket"),
  },
  {
    title: "Schedule",
    body: "Match times for the whole week, in South African time.",
    target: link("/schedule"),
  },
];

// The tour steps for each role, in the order they are shown.
const steps: Record<Role, Step[]> = {
  player: [
    {
      title: "Welcome to Crinkly",
      body: "This short tour shows where everything is. 16 players, one table, one champion.",
    },
    {
      title: "Tournaments",
      body: "Every open and upcoming tournament with its dates, R100 entry fee and registration times. Choose one to view and enter it.",
      page: "/player",
      target: link("/player/tournaments"),
    },
    {
      title: "Registration",
      body: "When entries open, choose every time slot you can play and confirm Friday. Entries open Wednesday 12:00 and close Thursday 20:00 in the week before play.",
      page: "/player",
      target: link("/player/register"),
    },
    {
      title: "My entry",
      body: "After the draw your qualifier appears here. Confirm your place in time, or decline so a reserve can play. Bring R100 cash if you haven’t paid.",
      page: "/player",
      target: link("/player/entry"),
    },
    {
      title: "My fixtures",
      body: "Your opponent, match time and live score. Win two frames to reach Friday.",
      page: "/player",
      target: link("/player/fixtures"),
    },
    {
      title: "Swaps",
      body: "Can’t make your slot? Ask another player to swap before Sunday 18:00. The organiser approves it.",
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
      body: "The full rulebook. Friday check-in is 17:00 sharp, with no grace period.",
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
      body: "The match in play. Start the clock, check the score with both players and approve an agreed result.",
      page: "/staff",
      target: link("/staff/table"),
    },
    {
      title: "Attendance",
      body: "Check players in and take R100 cash. You can also record advance cash before match night.",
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
      body: "Report a dispute or problem. An organiser decides. Disputes, walkovers and byes always go to an organiser.",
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
      body: "Pick the competition Monday and open registration. Each stage of the week runs from here.",
      page: "/organiser",
      target: link("/organiser/tournament"),
    },
    {
      title: "Users and roles",
      body: "Give people Staff or Organiser access. All staff and organisers can run any night.",
      page: "/organiser",
      target: link("/organiser/users"),
    },
    {
      title: "Draw",
      body: "Check the pairings and reserves, then approve the draw. It goes public Friday 12:00.",
      page: "/organiser",
      target: link("/organiser/draw"),
    },
    {
      title: "Payments",
      body: "Every fee, refund and credit. Prize money is worked out here, but you hand it over yourself.",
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
      body: "Private ratings, updated after every frame. Only organisers see them. Open “How ratings work” for the full guide.",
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
  const [card, setCard] = useState<{ top: number; left: number }>();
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
    const measure = () => setRect(element?.getBoundingClientRect());
    const find = () => {
      element = visible(target);
      if (element) {
        element.scrollIntoView({ block: "center", inline: "nearest" });
        measure();
      } else if (target && tries++ < 90) frame = requestAnimationFrame(find);
    };
    find();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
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

  // Place the card next to the highlight. Phones dock it at the bottom.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !rect || innerWidth < 640) return setCard(undefined);
    const { width, height } = el.getBoundingClientRect();
    const below = rect.bottom + 16 + height < innerHeight;
    const beside = rect.right + 16 + width < innerWidth;
    const top = beside
      ? Math.min(Math.max(12, rect.top), innerHeight - height - 12)
      : below
        ? rect.bottom + 16
        : Math.max(12, rect.top - height - 16);
    const left = beside
      ? rect.right + 16
      : Math.min(Math.max(12, rect.left), innerWidth - width - 12);
    setCard({ top, left });
  }, [rect, step]);

  // Whether this is the final step, which shows Finish instead of Next.
  const last = step === pages.length - 1;
  const pad = 6;

  return (
    <div className="tourLayer">
      {rect ? (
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
        className={"tourCard" + (card ? "" : rect ? " docked" : " centred")}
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
