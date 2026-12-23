// Checks the pure parts of notifications: the message id, dead-device detection, saving devices and the push sender with web-push mocked.
import { createECDH } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The push library is replaced, so no test ever contacts a push service.
const lib = vi.hoisted(() => ({
  setVapidDetails: vi.fn(),
  sendNotification: vi.fn(),
}));
vi.mock("web-push", () => lib);

import { alertRecords } from "../src/domain/erasure";
import { keyBytes, maxDevices, mergeDevices } from "../src/domain/push";
import { gone, messageId, nextNotice } from "../src/processor/notify";
import { pusher } from "../src/processor/webpush";
import { answerWindow } from "../src/domain/dayCheck";
import { night } from "./helpers/matchNight";

// A throwaway key pair made for this test only, in the URL-safe form the push library uses.
const pair = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: ecdh.getPrivateKey().toString("base64url"),
  };
};

describe("message ids", () => {
  const n = {
    purpose: "check",
    tournament: "t1",
    uid: "u1",
    date: "2027-02-08",
  };

  it("is the same for the same message and differs when any part differs", async () => {
    const id = await messageId(n);
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(await messageId({ ...n })).toBe(id);
    for (const change of [
      { purpose: "standby" },
      { tournament: "t2" },
      { uid: "u2" },
      { date: "2027-02-09" },
    ])
      expect(await messageId({ ...n, ...change })).not.toBe(id);
  });

  it("cannot mix up neighbouring parts", async () => {
    expect(await messageId({ ...n, purpose: "ab", tournament: "c" })).not.toBe(
      await messageId({ ...n, purpose: "a", tournament: "bc" }),
    );
  });
});

describe("dead devices", () => {
  it("treats only 404 and 410 as gone", () => {
    expect(gone({ statusCode: 404 })).toBe(true);
    expect(gone({ statusCode: 410 })).toBe(true);
    for (const e of [
      { statusCode: 500 },
      { statusCode: 429 },
      new Error("x"),
      null,
      undefined,
    ])
      expect(gone(e)).toBe(false);
  });
});

describe("saved devices", () => {
  it("replaces an older copy of the same address and keeps the newest five", () => {
    const row = (endpoint: string) => ({ endpoint });
    const full = ["a", "b", "c", "d", "e"].map(row);
    expect(mergeDevices(full, row("b")).map((d) => d.endpoint)).toEqual([
      "a",
      "c",
      "d",
      "e",
      "b",
    ]);
    const next = mergeDevices(full, row("f")).map((d) => d.endpoint);
    expect(next).toEqual(["b", "c", "d", "e", "f"]);
    expect(next).toHaveLength(maxDevices);
  });

  it("turns the public key text into the bytes the browser asks for", () => {
    expect(keyBytes(pair().publicKey)).toHaveLength(65);
  });

  it("names the records the removal must delete", () => {
    expect(alertRecords("u1")).toEqual({
      documents: ["pushSubscriptions/u1"],
      folders: ["inbox/u1/messages"],
    });
  });
});

describe("when the next message is due", () => {
  it("wakes at noon and 18:00 SAST the day before, then just after the deadline", () => {
    const s = night();
    const { open, deadline } = answerWindow(s, s.monday);
    const reminder = Date.parse("2027-02-07T18:00:00+02:00");
    expect(nextNotice([s], open - 5)).toBe(open);
    expect(nextNotice([s], open)).toBe(reminder);
    expect(nextNotice([s], reminder)).toBe(deadline + 1);
    expect(nextNotice([], 0)).toBeUndefined();
  });

  it("moves the reminder with the cutoff and skips it for a two-hour window", () => {
    const s = night();
    const { open } = answerWindow(s, s.monday);
    s.format.answerBy = "19:30";
    expect(nextNotice([s], open)).toBe(Date.parse("2027-02-07T17:30:00+02:00"));
    s.format.answerBy = "14:00";
    expect(nextNotice([s], open)).toBe(answerWindow(s, s.monday).deadline + 1);
  });
});

describe("the push sender", () => {
  const dir = mkdtempSync(join(tmpdir(), "push-"));
  const file = join(dir, "key.json");
  const device = {
    endpoint: "https://push.example/x",
    keys: { p256dh: "p", auth: "a" },
  };
  beforeEach(() => {
    lib.setVapidDetails.mockReset();
    lib.sendNotification.mockReset();
  });

  it("does nothing when no key file is set or the file is missing", () => {
    expect(pusher(undefined, "mailto:ops@example.test")).toBeUndefined();
    expect(
      pusher(join(dir, "none.json"), "mailto:ops@example.test"),
    ).toBeUndefined();
    expect(lib.setVapidDetails).not.toHaveBeenCalled();
  });

  it("sets the key and contact once, and sends the payload to the device", async () => {
    const keys = pair();
    writeFileSync(file, JSON.stringify(keys));
    const push = pusher(file, "mailto:ops@example.test")!;
    expect(lib.setVapidDetails).toHaveBeenCalledWith(
      "mailto:ops@example.test",
      keys.publicKey,
      keys.privateKey,
    );
    lib.sendNotification.mockResolvedValue({});
    await push.send(device, '{"title":"Hi"}');
    expect(lib.sendNotification).toHaveBeenCalledWith(
      device,
      '{"title":"Hi"}',
      expect.objectContaining({ TTL: expect.any(Number) }),
    );
  });

  it("limits queued pushes to their remaining window and drops expired ones", async () => {
    writeFileSync(file, JSON.stringify(pair()));
    const push = pusher(file, "mailto:ops@example.test")!;
    const now = vi.spyOn(Date, "now").mockReturnValue(10000);
    try {
      await push.send(device, "due", 13500);
      await push.send(device, "expired", 9999);
      expect(lib.sendNotification).toHaveBeenCalledExactlyOnceWith(
        device,
        "due",
        { TTL: 3, timeout: 10_000 },
      );
    } finally {
      now.mockRestore();
    }
  });

  it("passes the push service's refusal on, so a dead device can be found", async () => {
    writeFileSync(file, JSON.stringify(pair()));
    const push = pusher(file, "mailto:ops@example.test")!;
    lib.sendNotification.mockRejectedValue(
      Object.assign(new Error("gone"), { statusCode: 410 }),
    );
    await expect(push.send(device, "{}")).rejects.toSatisfy(gone);
  });

  it("refuses a missing contact and a key file with the wrong shape", () => {
    writeFileSync(file, JSON.stringify(pair()));
    expect(() => pusher(file, "")).toThrow(/CRINKLY_PUSH_SUBJECT/);
    expect(() => pusher(file, "ops@example.test")).toThrow(
      /CRINKLY_PUSH_SUBJECT/,
    );
    writeFileSync(file, JSON.stringify({ publicKey: "short" }));
    expect(() => pusher(file, "mailto:ops@example.test")).toThrow();
  });
});

// The real push library, not the mock above: the named imports exist and accept a key pair.
// The bundled worker failed once because it imported a default export that web-push does not have.
describe("real web-push library", () => {
  it("exports the functions the worker imports", async () => {
    const real = await vi.importActual<typeof import("web-push")>("web-push");
    const keys = pair();
    expect(typeof real.sendNotification).toBe("function");
    expect(() =>
      real.setVapidDetails(
        "mailto:test@example.org",
        keys.publicKey,
        keys.privateKey,
      ),
    ).not.toThrow();
  });
});
