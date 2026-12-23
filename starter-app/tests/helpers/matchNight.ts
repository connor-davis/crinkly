// Small real tournament fixtures shared by the domain and processor tests.
import { apply, blank, verify, type State } from "../../src/domain/competition";
import { action, type Action } from "../../src/domain/desk";
import { defaultFormat, layout, slots } from "../../src/domain/format";
import type { Role } from "../../src/app/demo";
import { termsVersion } from "../../src/domain/terms";

// Every test passes the independent bracket and ledger checks after each decision.
export function decide(
  s: State,
  a: Action,
  at?: number,
  uid = "owner",
  role: Role = "organiser",
  trusted = false,
) {
  const next = apply(
    s,
    uid,
    role,
    action.parse(a),
    at,
    a.kind === "join" ? "local-" + uid : "aabbcc00-0000-4000-8000-000000000001",
    [],
    at,
    [],
    trusted,
  );
  verify(next);
  return next;
}

// Four places and two ordered reserves keep the bracket small enough to inspect.
export function night(fee = 0, venueCut = 0, monday = "2027-02-08") {
  const format = {
    ...defaultFormat(monday),
    places: 4,
    bracket: 4,
    rounds: layout(monday, 4),
    fee,
    venueCut,
  };
  let s = decide(blank(), {
    kind: "create",
    name: "Night Cup",
    monday,
    allowOverlap: false,
    format,
  });
  for (let i = 0; i < 6; i++)
    s = decide(
      s,
      {
        kind: "join",
        name: "Player " + String.fromCharCode(65 + i),
        slots: slots(format).map((_, n) => n),
        knockouts: true,
        terms: termsVersion,
      },
      undefined,
      "p" + i,
      "player",
    );
  s = decide(decide(s, { kind: "draw" }), { kind: "release" });
  for (const uid of s.seats)
    s = decide(s, { kind: "confirm" }, undefined, uid, "player");
  return decide(s, { kind: "lock" });
}
