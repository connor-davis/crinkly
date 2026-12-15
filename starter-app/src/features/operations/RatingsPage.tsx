// Organiser rating replay page: synthetic frame replay with the optional private calculator hook.
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Facts, Note, OptionField, Panel } from "./WorkspaceParts";
import { margins } from "./workspaceHelpers";

// One sample frame: who won, and the balls left. A null margin marks an abnormal frame.
type SampleFrame = { winner: "a" | "b"; margin: number | null };

// The function that gives the rating changes for a list of sample frames.
type SampleChanges = (frames: SampleFrame[]) => {
  first: number;
  second: number;
  deltas: number[];
};

// The public build can rehearse which frames qualify without shipping a private calculator.
const sampleChanges = import.meta.env.DEV
  ? Object.values(
      import.meta.glob<SampleChanges>("./domain/replay.local.ts", {
        eager: true,
        import: "sampleChanges",
      }),
    )[0]
  : undefined;

// The rating replay screen. It shows sample changes only; real ratings stay private.
export function Ratings() {
  const [frames, setFrames] = useState<SampleFrame[]>([]);
  const [winner, setWinner] = useState<"a" | "b">("a");
  const [margin, setMargin] = useState("0");

  const changes = sampleChanges?.(frames);
  const movement = (delta: number) =>
    (delta >= 0 ? "+" : "−") + Math.abs(delta).toFixed(2);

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
            {frames.filter((f) => f.margin !== null).length} eligible ·{" "}
            {frames.filter((f) => f.margin === null).length} excluded
          </p>
        )}
        <div className="ws-form" role="group" aria-label="Sample frame">
          <div className="ws-pair">
            <OptionField
              label="Frame winner"
              value={winner}
              onChange={(value) => setWinner(value === "b" ? "b" : "a")}
              options={[
                { value: "a", label: "Sample A" },
                { value: "b", label: "Sample B" },
              ]}
            />
            <OptionField
              label="Balls remaining"
              value={margin}
              onChange={setMargin}
              options={[
                ...margins,
                { value: "abnormal", label: "Abnormal frame" },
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
                    margin: margin === "abnormal" ? null : Number(margin),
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
                    ? "Abnormal · 0.00 movement"
                    : changes
                      ? "+" +
                        changes.deltas[index].toFixed(2) +
                        " winner movement"
                      : "Eligible for private replay"}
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
              "Sequence",
              "Competition chronology, fixture order, then frame number",
            ],
            [
              "Normal frame",
              "Use both pre-frame ratings and apply opposite changes",
            ],
            ["Abnormal frame", "Zero movement"],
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
  );
}
