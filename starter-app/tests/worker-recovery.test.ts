// Worker recovery: short network errors, push retries, cancelled events, removal rules and the day check.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decide, night } from "./helpers/matchNight";
import { answerWindow, checkDay, playDates } from "../src/domain/dayCheck";
import { notices } from "../src/domain/notices";
import { erasureBlock, scrubbed } from "../src/domain/erasure";

// A small in-memory stand-in for the database. Listeners are kept so a test can feed them.
const h = vi.hoisted(() => ({
  listeners: [] as { ref: any; next: any }[],
  store: new Map<string, any>(),
  doc: {} as any,
  sets: [] as any[],
  rev: 0,
  reject: null as any,
  // Holds a transaction open, so a test can send a snapshot while it runs.
  hold: null as Promise<void> | null,
  runs: 0,
}));
vi.mock("../src/app/data", () => ({
  collection: (_d: any, p: string) => ({ k: "col", p, path: p }),
  doc: (_d: any, p: string) => ({ k: "doc", p, path: p }),
  query: (c: any, ...r: any[]) => ({ ...c, r }),
  where: (f: string) => ({ f }),
  orderBy: () => 0,
  limit: () => 0,
  serverTimestamp: () => "SERVER_TS",
  onSnapshot: (ref: any, _o: any, next: any) => {
    h.listeners.push({ ref, next });
    return () => {};
  },
  runTransaction: async (_db: any, fn: any) => {
    h.runs++;
    if (h.hold) await h.hold;
    if (h.reject) {
      const e = h.reject;
      h.reject = null;
      throw e;
    }
    const tx = {
      get: async (ref: any) => ({
        get: (f: string) =>
          ref.p.startsWith("requests/")
            ? h.doc[f]
            : f === "revision"
              ? h.rev
              : undefined,
      }),
      set: (_r: any, data: any) => {
        h.sets.push(data);
        h.doc = data;
      },
    };
    return fn(tx);
  },
  getDocFromServer: async (r: any) => ({
    exists: () => h.store.has(r.path),
    get: (f: string) => h.store.get(r.path)?.[f],
  }),
  getDocsFromServer: async () => ({ docs: [] }),
  setDoc: async (r: any, d: any) => void h.store.set(r.path, d),
  updateDoc: async (r: any, d: any) =>
    void h.store.set(r.path, { ...h.store.get(r.path), ...d }),
  deleteDoc: async (r: any) => void h.store.delete(r.path),
  writeBatch: () => ({ delete() {}, commit: async () => {} }),
}));
import { watchDeadlines } from "../src/processor/deadlines";
import {
  deliverDue,
  retryLater,
  watchNotices,
  type Later,
} from "../src/processor/notify";
import { scrubSeries } from "../src/processor/erasure";
import { subscriptionPath } from "../src/app/paths";

const meta = { fromCache: false, hasPendingWrites: false };
const state = () => night(0, 0, "2027-02-08");
beforeEach(() => {
  h.listeners = [];
  h.store.clear();
  h.doc = {};
  h.sets = [];
  h.reject = null;
  h.hold = null;
  h.runs = 0;
});
afterEach(() => vi.useRealTimers());

// Finding 1: a short network error waits and tries again. Only a long run of errors stops the worker.
it("retries a deadline after a short network error and stops only after the cap", async () => {
  const s = state();
  h.rev = s.revision;
  vi.useFakeTimers({
    now: answerWindow(s, playDates(s)[0]).deadline + 60_000,
  });
  const failed = vi.fn();
  const stop = watchDeadlines({} as any, "worker", failed);
  h.reject = Object.assign(Error("offline"), { code: "unavailable" });
  h.listeners
    .find((l) => l.ref.k === "col")!
    .next({
      metadata: meta,
      docs: [{ data: () => s }],
    });
  await vi.advanceTimersByTimeAsync(10);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6_000);
  expect(h.sets.length).toBe(1);
  // A lasting error is passed on at once.
  stop();
  const failed2 = vi.fn();
  const stop2 = watchDeadlines({} as any, "worker", failed2);
  h.sets = [];
  h.reject = Object.assign(Error("nope"), { code: "permission-denied" });
  h.listeners
    .filter((l) => l.ref.k === "col")
    .at(-1)!
    .next({
      metadata: meta,
      docs: [{ data: () => s }],
    });
  await vi.advanceTimersByTimeAsync(10);
  expect(failed2).toHaveBeenCalledTimes(1);
  stop2();
});

// Two deadline writes at once: the rules refuse the second, and that refusal stops the worker.
it("never writes a second deadline request while one is still being written", async () => {
  const s = state();
  vi.useFakeTimers({
    now: answerWindow(s, playDates(s)[0]).deadline + 60_000,
  });
  let release = () => {};
  h.hold = new Promise((done) => (release = done));
  // The first write finds an old revision, so it queues nothing.
  h.rev = s.revision + 1;
  const stop = watchDeadlines({} as any, "worker", vi.fn());
  const events = h.listeners.find((l) => l.ref.k === "col")!;
  const queue = h.listeners.find((l) => l.ref.k === "doc")!;
  const snapshot = (at = s) =>
    events.next({ metadata: meta, docs: [{ data: () => at }] });
  snapshot();
  await vi.advanceTimersByTimeAsync(10);
  // The tournament changes and the queue settles while that write is still open.
  snapshot({ ...s, revision: s.revision + 1 });
  queue.next({ metadata: meta, get: () => undefined });
  await vi.advanceTimersByTimeAsync(10);
  expect(h.runs).toBe(1);
  // The change that arrived meanwhile is not lost: its job is written next.
  release();
  await vi.advanceTimersByTimeAsync(10);
  expect(h.sets.map((d) => d.revision)).toEqual([s.revision + 1]);
  stop();
});

// Finding 3: a player who is already checked in keeps the place, even when the check runs late.
it("a late day check never frees a checked-in player", () => {
  let s = night(100, 0, "2027-02-08");
  const date = playDates(s)[0];
  s = decide(s, {
    kind: "attendance",
    fixture: 0,
    side: "a",
    present: true,
    cashReceived: true,
  });
  const name = s.fixtures[0].a;
  checkDay(s, date, answerWindow(s, date).deadline + 20 * 3_600_000);
  expect(s.fixtures[0].empty ?? []).not.toContain("a");
  expect(s.fixtures[0].a).toBe(name);
  expect(
    s.payments?.every(
      (p) =>
        p.state === "Received" || p.player !== s.seats[s.fixtures[0].seats[0]],
    ),
  ).toBe(true);
  // The other side did not answer and is not here, so it is still freed.
  expect(s.fixtures[0].empty).toContain("b");
});

// Finding 4: a cancelled event tells players with a place or reserve spot once, and shows refunds.
it("tells players about a cancelled event and delivers the refund messages", async () => {
  let s = night(100, 0, "2027-02-08");
  s = decide(s, { kind: "prepay", seat: 0, reference: "ADV-1" });
  s = decide(s, { kind: "cancel", reason: "Power cut" } as any);
  const now = answerWindow(s, playDates(s)[0]).open + 60_000;
  const list = notices(s, now);
  const who = new Set([...s.seats, ...(s.reserves ?? [])]);
  expect(
    list
      .filter((n) => n.purpose === "cancelled")
      .map((n) => n.uid)
      .sort(),
  ).toEqual([...who].sort());
  expect(list.some((n) => n.purpose === "refundApproved")).toBe(true);
  expect(
    list.some((n) =>
      ["placeFreed", "reserveSeated", "check"].includes(n.purpose),
    ),
  ).toBe(false);
  // The worker feeds recent cancelled events to delivery, and a second run adds nothing.
  const stop = watchNotices({} as any);
  const recent = h.listeners.find((l) =>
    l.ref.r?.some((c: any) => c.f === "cancelledAt"),
  )!;
  recent.next({ metadata: meta, docs: [{ data: () => s }] });
  await vi.waitFor(() => expect(h.store.size).toBeGreaterThanOrEqual(who.size));
  const rows = h.store.size;
  recent.next({ metadata: meta, docs: [{ data: () => s }] });
  await new Promise((r) => setTimeout(r, 50));
  expect(h.store.size).toBe(rows);
  stop();
});

const live = () => {
  const s = state();
  const now = answerWindow(s, playDates(s)[0]).open + 60_000;
  const due = notices(s, now);
  const subscribe = () => {
    h.store.clear();
    for (const n of due)
      h.store.set(subscriptionPath(n.uid), {
        endpoints: [
          { endpoint: "e-" + n.uid, keys: { p256dh: "x", auth: "y" } },
        ],
      });
  };
  return { s, now, due, subscribe };
};
const inbox = () => [...h.store.keys()].filter((k) => k.startsWith("inbox/"));

// Finding 5: a push that failed for a passing reason is tried again while it is still useful.
it("tries a failed push again, but not a refusal that will not change", async () => {
  const { s, now, due, subscribe } = live();
  subscribe();
  const send = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(Error("x"), { statusCode: 500 }))
    .mockRejectedValueOnce(Object.assign(Error("x"), { statusCode: 400 }))
    .mockResolvedValue(undefined);
  const later: Later[] = [];
  await deliverDue({} as any, { send }, [s], now, new Set(), later);
  expect(later.length).toBe(1);
  expect(later[0].uid).toBe(due[0].uid);
  await retryLater({} as any, { send }, later, now + 60_000);
  expect(
    send.mock.calls.filter((c) => c[0].endpoint === "e-" + due[0].uid).length,
  ).toBe(2);
  // The 400 refusal is never repeated.
  expect(
    send.mock.calls.filter((c) => c[0].endpoint === "e-" + due[1].uid).length,
  ).toBe(1);
  expect(later.length).toBe(0);
  // A message that is no longer useful is dropped.
  later.push({
    uid: due[0].uid,
    payload: "{}",
    endpoints: ["e-" + due[0].uid],
    tries: 1,
    expiresAt: now - 1,
  });
  const before = send.mock.calls.length;
  await retryLater({} as any, { send }, later, now);
  expect(send.mock.calls.length).toBe(before);
});

// Finding 6: one hung phone never blocks the other inbox rows or pushes.
it("a hung phone does not block the others", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { s, now, due, subscribe } = live();
  subscribe();
  const hang = due[0].uid;
  const send = vi.fn((d: any) =>
    d.endpoint === "e-" + hang
      ? new Promise<void>(() => {})
      : Promise.resolve(),
  );
  const later: Later[] = [];
  const run = deliverDue({} as any, { send }, [s], now, new Set(), later);
  // Every inbox row is already saved, and every other phone was pushed, while one hangs.
  await vi.waitFor(() => expect(send.mock.calls.length).toBe(due.length));
  expect(inbox().length).toBe(due.length);
  await vi.advanceTimersByTimeAsync(20_000);
  await run;
  expect(later.map((l) => l.uid)).toEqual([hang]);
});

// Finding 7: removal keeps fixed words, and changes only the removed account's series rows.
it("removal leaves structural words and other players with the same name alone", () => {
  const receipt = {
    action: { kind: "cash" },
    description: "R100 received · Cash",
  };
  const r = scrubbed(receipt, { names: ["Cash"] }, "Former player");
  expect(r.value.action.kind).toBe("cash");
  expect(r.value.description).toBe("R100 received · Former player");
  const series = {
    standings: [{ name: "John Smith" }, { name: "John Smith" }],
    places: [{ name: "John Smith" }, { name: "John Smith" }],
    settlements: [
      { player: "u1", name: "John Smith" },
      { player: "u2", name: "John Smith" },
    ],
  };
  const out = scrubSeries(series, 1, "u2", "Former player");
  expect(out.value.standings!.map((x) => x.name)).toEqual([
    "John Smith",
    "Former player",
  ]);
  expect(out.value.places!.map((x) => x.name)).toEqual([
    "John Smith",
    "Former player",
  ]);
  expect(out.value.settlements!.map((x) => x.name)).toEqual([
    "John Smith",
    "Former player",
  ]);
  expect(scrubSeries(series, -1, "u3", "Former player").changed).toBe(false);
  // Running it again changes nothing.
  expect(scrubSeries(out.value, 1, "u2", "Former player").changed).toBe(false);
});

// Finding 8: a player in an open series cannot be removed until it settles.
it("blocks removal while the player is in an open series", () => {
  const open = [{ name: "Winter series", phase: "Open", players: ["u1"] }];
  expect(erasureBlock("u1", [], [], open)).toMatch(
    /Winter series.*Settle the series first/,
  );
  expect(erasureBlock("u2", [], [], open)).toBeUndefined();
  expect(
    erasureBlock("u1", [], [], [{ ...open[0], phase: "Settled" }]),
  ).toBeUndefined();
});
