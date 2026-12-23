import { afterEach, expect, it, vi } from "vitest";
import type { Firestore } from "firebase/firestore";
import { createBoardCollection } from "../src/app/boardCollection";
import { boardScope } from "../src/app/boardSource";
import { demoBoard } from "../src/app/demo";

const listen = vi.hoisted(() => vi.fn());
vi.mock("../src/app/data", () => ({
  onSnapshot: listen,
  collection: () => "publicCompetitions",
  where: (...args: unknown[]) => args,
  query: (...args: unknown[]) => args,
  documentId: () => "__name__",
  limit: (n: number) => n,
}));
const id = "2027-02-08-5eed01";
const second = "2027-02-15-abcdef";
const db = {} as Firestore;
const record = (id: string, pot = 0) => ({
  id,
  data: vi.fn(() => ({ ...demoBoard, id, pot })),
});
const snapshot = (
  docs: { id: string; data: () => unknown }[],
  fromCache = false,
  hasPendingWrites = false,
) => ({
  docs,
  metadata: { fromCache, hasPendingWrites },
  docChanges: () => docs.map((doc) => ({ doc, type: "modified" })),
});
afterEach(() => listen.mockReset());

it("only requests all boards for screens that need a list or a featured board", () => {
  for (const path of ["/bracket", "/schedule", "/tv", "/matches/Q1", "/"]) {
    expect(boardScope(path, id, true)).toBe(id);
    expect(boardScope(path, undefined, true)).toBe("all");
    expect(boardScope(path, id, false)).toBeNull();
  }
  for (const path of [
    "/account",
    "/rules",
    "/privacy",
    "/terms",
    "/alerts",
    "/leaderboard",
    "/setup",
  ])
    expect(boardScope(path, id, true)).toBeNull();
  expect(boardScope("/tournaments", id, true)).toBe("all");
  expect(boardScope("/organiser/tournament", id, true)).toBe("all");
});

it("leaves Firestore disconnected when a page needs no boards", async () => {
  const source = createBoardCollection(db, null);
  const sub = source.subscribeChanges(() => {});
  expect(listen).not.toHaveBeenCalled();
  expect(source.size).toBe(0);
  sub.unsubscribe();
  await source.cleanup();
});

it("shares one selected-board listener and releases it after the last consumer", async () => {
  const stop = vi.fn();
  listen.mockReturnValue(stop);
  const source = createBoardCollection(db, id);
  const one = source.subscribeChanges(() => {});
  const two = source.subscribeChanges(() => {});
  expect(listen).toHaveBeenCalledOnce();
  expect(listen.mock.calls[0][0]).toEqual([
    "publicCompetitions",
    ["published", "==", true],
    ["__name__", "==", id],
    1,
  ]);
  one.unsubscribe();
  expect(stop).not.toHaveBeenCalled();
  two.unsubscribe();
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it("reports an inaccessible direct link as unavailable without hiding list errors", async () => {
  for (const scope of [id, "all"]) {
    const source = createBoardCollection(db, scope);
    const sub = source.subscribeChanges(() => {});
    const [, , emit, fail] = listen.mock.calls.at(-1)!;
    emit(snapshot([record(id)]));
    fail({ code: "permission-denied" });
    expect(source.size).toBe(1);
    expect(source.get("status")).toMatchObject({ error: scope === "all" });
    sub.unsubscribe();
    await source.cleanup();
  }
});

it("applies changes without re-parsing unrelated boards, handles removals and resets on error", async () => {
  const source = createBoardCollection(db, "all");
  const sub = source.subscribeChanges(() => {});
  const [, , emit, fail] = listen.mock.calls[0];
  const a = record(id),
    b = record(second);
  emit(snapshot([a, b], true));
  expect(source.get("status")).toMatchObject({ cached: true });
  const updated = record(id, 200);
  emit({
    ...snapshot([updated, b]),
    docChanges: () => [{ doc: updated, type: "modified" }],
  });
  expect(b.data).toHaveBeenCalledOnce();
  expect(source.get("event/" + id)).toMatchObject({ event: { pot: 200 } });
  expect(source.get("status")).toMatchObject({ cached: false });
  emit({
    ...snapshot([updated]),
    docChanges: () => [{ doc: b, type: "removed" }],
  });
  expect(source.has("event/" + second)).toBe(false);
  emit(snapshot([record(id, 350)], false, true));
  expect(source.get("event/" + id)).toMatchObject({ event: { pot: 200 } });
  emit({ ...snapshot([record(id, 300)]), docChanges: () => [] });
  expect(source.get("event/" + id)).toMatchObject({ event: { pot: 300 } });
  emit(
    snapshot([
      {
        id,
        data: vi.fn(() => ({ published: true, privateField: "invalid" })),
      },
    ]),
  );
  expect(source.has("event/" + id)).toBe(false);
  emit(snapshot([a, b]));
  fail(new Error("unavailable"));
  expect(source.size).toEqual(1);
  expect(source.get("status")).toMatchObject({ error: true });
  sub.unsubscribe();
  await source.cleanup();
});
