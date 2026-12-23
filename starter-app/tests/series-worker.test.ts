// Runs sponsor editing, two-week rollover and manual series settlement through the real rules and worker.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { expect, it } from "vitest";
import { workerRules } from "../scripts/worker-rules";
import {
  processRequest,
  checkPublication,
  publicBoard,
} from "../src/processor/organiser";
import { runErasure } from "../src/processor/erasure";
import { verifySeries } from "../src/processor/series";
import { runTransaction } from "firebase/firestore";
import { seriesId } from "../src/domain/series";
import { tournamentId } from "../src/domain/tournaments";
import { race } from "../src/domain/format";
import { blank, type State } from "../src/domain/competition";
import { clubActions, type Action } from "../src/domain/desk";
import { night, decide } from "./helpers/matchNight";
import { stripHeaders } from "../src/domain/banner";
import type { Sponsor } from "../src/domain/sponsors";

const poster = stripHeaders(
  "data:image/jpeg;base64," +
    readFileSync("tests/banner.jpg").toString("base64"),
);
const offer: Sponsor = {
  name: "Waterfall Shop",
  cash: 200,
  multiplier: 2,
  items: [{ what: "Dinner", count: 2, place: 1 }],
};

// Produces a checked reconciliation fixture; only the finish itself is performed by the worker.
function ready(monday: string, id: string, sid: string) {
  let s = night(100, 10, monday);
  s.entries.at(-1)!.name = "Former player";
  s.id = id;
  s.series = sid;
  s.format.sponsors = [offer];
  while (s.phase === "Playing") {
    const m = s.fixtures[s.current];
    for (const side of ["a", "b"] as const) {
      if (!s.paid.includes(m[side])) s = decide(s, { kind: "cash", side });
      if (s.attendance[m[side]] !== true)
        s = decide(s, { kind: "check", side, present: true });
    }
    s = decide(s, { kind: "break" });
    for (let i = 0; i < race(s.format, m.id); i++)
      s = decide(s, { kind: "frame", side: "a", margin: 0, reason: null });
    s = decide(s, { kind: "approve" });
  }
  return s;
}

it("publishes sponsor promises and two rolled-over weeks, refuses early settlement and publishes private manual awards once", async () => {
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:18588");
  const env = await initializeTestEnvironment({
    projectId: "demo-crinkly-timetable",
    firestore: {
      host: "127.0.0.1",
      port: 18588,
      rules: workerRules(readFileSync("firestore.rules", "utf8")),
    },
  });
  const user = (uid: string) =>
    env
      .authenticatedContext(uid, {
        email_verified: true,
        email: uid + "@example.test",
        firebase: { sign_in_provider: "google.com", identities: {} },
      })
      .firestore() as unknown as Firestore;
  const machine = env
    .authenticatedContext("robot", {
      crinklyProcessor: true,
      firebase: { sign_in_provider: "custom", identities: {} },
    })
    .firestore() as unknown as Firestore;
  const owner = user("owner");
  const read = async (path: string) =>
    (await getDocFromServer(doc(machine, path))).data();
  const send = async (state: State, action: Action, id = randomUUID()) => {
    const club = (clubActions as readonly string[]).includes(action.kind);
    await setDoc(doc(owner, "requests/owner"), {
      uid: "owner",
      role: "organiser",
      id,
      week: club ? "" : state.monday,
      revision: club ? 0 : state.revision,
      ...(club ? {} : { tournament: state.id }),
      action,
      at: serverTimestamp(),
      pendingAt: serverTimestamp(),
    });
    await processRequest(machine, { worker: "robot" }, "owner", id, false);
    return { id, result: (await read("requests/owner"))! };
  };
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.doc("internal/processor").set({ uid: "robot", enabled: true });
      for (const uid of [
        "owner",
        "staff",
        ...Array.from({ length: 6 }, (_, i) => "p" + i),
      ])
        await db.doc("members/" + uid).set({
          role:
            uid === "owner"
              ? "organiser"
              : uid === "staff"
                ? "staff"
                : "player",
          email: uid + "@example.test",
        });
    });
    const key = randomUUID();
    const sid = seriesId(key);
    const monday = "2099-01-05";
    const one = ready(monday, tournamentId(monday, key), sid);
    const created = await send(
      blank(),
      {
        kind: "create",
        name: "Week one",
        monday,
        allowOverlap: true,
        format: one.format,
        newSeries: { name: "Winter Cup", split: [70, 30] },
      },
      key,
    );
    expect(created.result.error).toBeUndefined();
    const nonCanonical = await send(blank(), {
      kind: "create",
      name: "Bad format",
      monday,
      allowOverlap: true,
      format: { ...one.format, sponsors: [{ ...offer, name: "Shop " }] },
    });
    expect(nonCanonical.result.error).toMatch(/spaces/);
    const initial = (await read("tournaments/" + one.id))! as State;
    const edited = await send(initial, {
      kind: "sponsors",
      sponsors: [
        offer,
        { ...offer, name: "Second shop", multiplier: 1, cash: 10 },
      ],
    });
    expect(edited.result.error).toBeUndefined();
    expect(
      (await read("publicCompetitions/" + one.id))?.format.sponsors,
    ).toHaveLength(2);
    const invalid = await send(
      (await read("tournaments/" + one.id))! as State,
      { kind: "sponsors", sponsors: [offer, offer] },
    );
    expect(invalid.result.error).toBeTruthy();
    const six = Array.from({ length: 6 }, (_, i) => ({
      ...offer,
      name: "Shop " + i,
      multiplier: 1 as const,
      items: Array(10).fill(offer.items[0]),
    }));
    expect(
      (
        await send((await read("tournaments/" + one.id))! as State, {
          kind: "sponsors",
          sponsors: six,
        })
      ).result.error,
    ).toBeUndefined();
    // Even a forged trusted publication cannot publish an oversized logo or two multipliers.
    for (const bad of [
      [offer, offer],
      [{ ...offer, logo: "data:image/webp;base64," + "A".repeat(40960) }],
      Array(7).fill({ ...offer, multiplier: 1 }),
    ]) {
      const state = (await read("tournaments/" + one.id))! as State;
      const id = randomUUID();
      const action = { kind: "sponsors", sponsors: bad };
      await setDoc(doc(owner, "requests/owner"), {
        uid: "owner",
        role: "organiser",
        id,
        week: state.monday,
        tournament: state.id,
        revision: state.revision,
        action,
        at: serverTimestamp(),
        pendingAt: serverTimestamp(),
      });
      const source = (
        await getDocFromServer(doc(owner, "requests/owner"))
      ).data()!;
      const after = {
        ...state,
        format: { ...state.format, sponsors: bad },
        revision: state.revision + 1,
        lastOperation: id,
      };
      const batch = writeBatch(machine);
      batch.set(doc(machine, "club/control"), {
        lastOperation: id,
        revision: 0,
      });
      batch.set(doc(machine, "operations/" + id), {
        uid: "owner",
        role: "organiser",
        week: state.monday,
        tournament: state.id,
        ownSeat: -1,
        fingerprint: "a".repeat(64),
        revision: after.revision,
        action,
        operator: "robot",
        at: serverTimestamp(),
        submitted: source.at,
      });
      batch.set(doc(machine, "tournaments/" + one.id), after);
      // The raw board bypasses Zod deliberately, so rejection here proves the database checks too.
      batch.set(doc(machine, "publicCompetitions/" + one.id), {
        ...publicBoard(state),
        format: after.format,
      });
      await assertFails(batch.commit());
      await env.withSecurityRulesDisabled((ctx) =>
        ctx.firestore().doc("requests/owner").delete(),
      );
    }
    const secondKey = randomUUID();
    const two = ready("2099-01-12", tournamentId("2099-01-12", secondKey), sid);
    expect(
      (
        await send(
          blank(),
          {
            kind: "create",
            name: "Week two",
            monday: two.monday,
            allowOverlap: true,
            format: two.format,
            series: sid,
          },
          secondKey,
        )
      ).result.error,
    ).toBeUndefined();
    expect(
      (await send(blank(), { kind: "settleSeries", series: sid })).result.error,
    ).toMatch(/Finish every/);
    // Replace the two brackets with independently checked played fixtures, then exercise the existing finish path.
    for (const original of [one, two]) {
      let s = { ...original, revision: 5 };
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await db.doc("tournaments/" + s.id).set(s);
        await db.doc("publicCompetitions/" + s.id).set(publicBoard(s));
        await db
          .doc("club/ratings")
          .set({ week: s.monday, revision: s.revision });
        await db.doc("registrationWindows/" + s.id).update({ open: false });
      });
      expect((await send(s, { kind: "rebuild" })).result.error).toBeUndefined();
      s = (await read("tournaments/" + s.id))! as State;
      const finished = await send(s, { kind: "finish" });
      expect(finished.result.error).toBeUndefined();
      const pot = (await read("series/" + sid))!.pot;
      expect(pot).toBe(original.id === one.id ? 920 : 1840);
      await processRequest(
        machine,
        { worker: "robot" },
        "owner",
        finished.id,
        false,
      );
      expect((await read("series/" + sid))!.pot).toBe(pot);
      for (const uid of s.seats)
        expect(
          (await read("statements/" + uid))?.[s.id]?.award,
        ).toBeUndefined();
    }
    const settled = await send(blank(), { kind: "settleSeries", series: sid });
    expect(settled.result.error).toBeUndefined();
    const table = (await read("publicSeries/" + sid))!;
    expect(table.phase).toBe("Settled");
    expect(
      table.places.reduce(
        (n: number, p: { amount: number }) => n + p.amount,
        0,
      ),
    ).toBe(1800);
    expect(table.carry).toBe(40);
    expect((await read("club/prizeFund"))?.balance).toBe(40);
    await assertSucceeds(getDocFromServer(doc(owner, "club/prizeFund")));
    await assertFails(getDocFromServer(doc(user("p0"), "club/prizeFund")));
    await assertFails(
      updateDoc(doc(owner, "club/prizeFund"), { balance: 900 }),
    );
    expect(table).not.toHaveProperty("players");
    expect(table).not.toHaveProperty("settlements");
    const privateSeries = (await read("series/" + sid))!;
    for (const row of privateSeries.settlements)
      expect(
        (await read("statements/" + row.player))?.["series-" + sid]?.award
          .amount,
      ).toBe(row.amount);
    await checkPublication(machine);
    const settledReceipt = (await read("operations/" + settled.id))!;
    await env.withSecurityRulesDisabled((ctx) =>
      ctx
        .firestore()
        .doc("series/" + sid)
        .update({
          settlements: privateSeries.settlements.map(
            (row: object, i: number) =>
              i === 0 ? { ...row, amount: 999999 } : row,
          ),
        }),
    );
    await expect(
      runTransaction(machine, (tx) =>
        verifySeries(tx, machine, sid, settled.id, settledReceipt.seriesHash),
      ),
    ).rejects.toThrow(/settlement records/);
    await env.withSecurityRulesDisabled((ctx) =>
      ctx
        .firestore()
        .doc("series/" + sid)
        .set(privateSeries),
    );
    expect(
      (await send(blank(), { kind: "settleSeries", series: sid })).result.error,
    ).toMatch(/already settled/);
    for (const uid of ["p0", "staff"]) {
      await assertFails(getDocFromServer(doc(user(uid), "series/" + sid)));
      await assertFails(
        updateDoc(doc(user(uid), "publicSeries/" + sid), { pot: 0 }),
      );
      await assertFails(
        updateDoc(doc(user(uid), "tournaments/" + one.id), {
          format: one.format,
        }),
      );
    }
    const guest = env
      .unauthenticatedContext()
      .firestore() as unknown as Firestore;
    await assertSucceeds(getDocFromServer(doc(guest, "publicSeries/" + sid)));
    await assertFails(getDocFromServer(doc(guest, "series/" + sid)));
    await assertFails(updateDoc(doc(owner, "publicSeries/" + sid), { pot: 0 }));
    const leaver = privateSeries.players[0];
    const formerName = privateSeries.standings[0].name;
    await env.withSecurityRulesDisabled((ctx) =>
      ctx
        .firestore()
        .doc("members/" + leaver)
        .update({ erasureRequested: true }),
    );
    expect(
      (await send(blank(), { kind: "forget", target: leaver })).result.error,
    ).toBeUndefined();
    expect(await runErasure(machine, { size: 2 })).toBe(true);
    const cleaned = (await read("publicSeries/" + sid))!;
    expect(JSON.stringify(cleaned)).not.toContain(formerName);
    expect(cleaned.standings[0].name).toBe("Former player 2");
    expect(await read("statements/" + leaver)).toBeUndefined();
    await assertFails(
      setDoc(doc(machine, "inbox/" + leaver + "/messages/late-series"), {
        title: "Series settled",
        body: "Collect your prize",
        link: "/app/series/" + sid,
        at: serverTimestamp(),
        read: false,
      }),
    );
    const receipt = (await read("operations/" + settled.id))!;
    await runTransaction(machine, (tx) =>
      verifySeries(tx, machine, sid, settled.id, receipt.seriesHash),
    );
    const nextKey = randomUUID();
    const useFund: Action = {
      kind: "create",
      name: "Next event",
      monday,
      allowOverlap: true,
      fundSequence: 1,
      format: { ...one.format, carryIn: 40 },
    };
    expect(
      (await send(blank(), useFund, nextKey)).result.error,
    ).toBeUndefined();
    expect((await read("club/prizeFund"))?.balance).toBe(0);
    expect((await send(blank(), useFund)).result.error).toMatch(
      /fund has changed/,
    );
    const nextEvent = (await read(
      "tournaments/" + tournamentId(monday, nextKey),
    )) as State;
    expect(nextEvent.format.carryIn).toBe(40);
    expect(
      (await send(nextEvent, { kind: "cancel", reason: "Venue cannot open" }))
        .result.error,
    ).toBeUndefined();
    expect((await read("club/prizeFund"))?.balance).toBe(40);
    expect((await send(blank(), useFund)).result.error).toMatch(
      /fund has changed/,
    );
    await checkPublication(machine);

    // The largest request the app can send: a new series, the carried fund and a poster together.
    const { result } = await send(blank(), {
      ...useFund,
      name: "Spring opener",
      newSeries: { name: "Spring Cup", split: [70, 30] },
      fundSequence: (await read("club/prizeFund"))!.sequence,
      banner: poster,
    });
    expect(result.error).toBeUndefined();
    expect((await read("club/prizeFund"))?.balance).toBe(0);
    await checkPublication(machine);
  } finally {
    await env.cleanup();
  }
}, 60000);
