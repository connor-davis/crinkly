// Small widgets shared by the public pages: a wait-for-scores gate and the live match card.
import { Link } from "@tanstack/react-router";
import { ArrowRight, Radio } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { bestOf } from "../domain/format";
import type { Match } from "./model";
import { publicBoard } from "./sessionContext";

// Shows its children with the match list once scores have loaded. Until then it shows a status message.
export function WithMatches({
  children,
}: {
  children: (matches: Match[]) => ReactNode;
}) {
  const { matches, error } = useContext(publicBoard);
  return matches ? (
    children(matches)
  ) : (
    <p role="status" className="notice">
      {error
        ? "Scoreboard unavailable. Check your connection."
        : "Connecting to the scoreboard…"}
    </p>
  );
}

// The live match card, linking to the match page and showing the provisional score.
export function Live({ m }: { m: Match }) {
  const { format } = useContext(publicBoard);
  return (
    <Link className="liveBox" to="/matches/$matchId" params={{ matchId: m.id }}>
      <div className="liveMeta">
        <span>
          <Radio size={16} />
          {m.hold ?? m.outcome ?? "Live"} · {m.id}
        </span>
        Table 1 <i /> Best of {bestOf(format, m.id)}
      </div>
      <div className="liveScore" aria-live="polite">
        <span>{m.a}</span>
        <b key={"a" + m.x}>
          {m.outcome === "Vacancy" || m.outcome === "Bye" ? "–" : m.x}
        </b>
        <i>:</i>
        <b key={"b" + m.y}>
          {m.outcome === "Vacancy" || m.outcome === "Bye" ? "–" : m.y}
        </b>
        <span>{m.b}</span>
      </div>
      <div className="liveMore">
        Provisional score <ArrowRight size={15} />
      </div>
    </Link>
  );
}
