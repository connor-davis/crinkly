// Staff scoring page: draft frame tally, abnormal frame reasons and frame rules.
import { useContext, useState } from "react";
import type { Match } from "../../app/model";
import { publicBoard } from "../../app/sessionContext";
import { Button } from "../../components/ui/button";
import { Facts, MatchTool, OptionField, Panel } from "./WorkspaceParts";
import { abnormalReasons, margins, raceTo } from "./workspaceHelpers";

// One draft frame. It is either a normal frame with balls left, or an abnormal frame with a reason.
type Frame =
  { winner: "a" | "b"; margin: number } | { winner: "a" | "b"; reason: string };

// The draft card for one match. Staff add frames and the tally updates until the match is decided.
function ScoreSheet({ match }: { match: Match }) {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [winner, setWinner] = useState("");
  const [kind, setKind] = useState("normal");
  const [margin, setMargin] = useState("0");
  const [reason, setReason] = useState("");

  const x = frames.filter((frame) => frame.winner === "a").length;
  const y = frames.length - x;
  const { format } = useContext(publicBoard);
  const target = raceTo(match, format);
  const complete = x === target || y === target;
  const player = (side: "a" | "b") => (side === "a" ? match.a : match.b);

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
          ? player(x === target ? "a" : "b") + " wins the draft result"
          : "Draft tally · First to " + target}
      </p>
      {frames.length > 0 && (
        <ol className="ws-frames" aria-label="Draft frames">
          {frames.map((frame, index) => (
            <li key={index}>
              <span>{player(frame.winner)}</span>
              <small>
                {"margin" in frame
                  ? "Margin " + frame.margin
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
              { value: "", label: "Choose winner" },
              { value: "a", label: match.a },
              { value: "b", label: match.b },
            ]}
          />
          <div className="ws-pair">
            <OptionField
              label="Frame type"
              value={kind}
              onChange={setKind}
              options={[
                { value: "normal", label: "Normal frame" },
                { value: "abnormal", label: "Abnormal frame" },
              ]}
            />
            {kind === "normal" ? (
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
            disabled={!winner || (kind === "abnormal" && !reason)}
            onClick={() => {
              if (winner !== "a" && winner !== "b") return;
              if (kind === "abnormal" && !reason) return;
              setFrames([
                ...frames,
                kind === "normal"
                  ? { winner, margin: Number(margin) }
                  : { winner, reason },
              ]);
              setWinner("");
              setMargin("0");
              setReason("");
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
  );
}

// The scoring screen. Each match gets a draft score sheet; nothing is saved from here.
export function Scoring({ matches }: { matches: Match[] }) {
  const { format } = useContext(publicBoard);
  return (
    <div className="ws-split">
      <MatchTool title="Match sheet" matches={matches}>
        {(match) => <ScoreSheet match={match} />}
      </MatchTool>
      <Panel title="Frame rules">
        <Facts
          items={[
            ...format.rounds.map(
              (r) => [r.name, "First to " + r.race] as [string, string],
            ),
            ["Normal frame", "Record winner and 0–7 balls remaining"],
            ["Abnormal frame", "Record winner and reason. Leave margin blank."],
          ]}
        />
        <p>
          Confirm the score verbally with both players. Abnormal frames count
          toward the result and are skipped during rating replay.
        </p>
      </Panel>
    </div>
  );
}
