// Small pure helpers for saving a phone's web push address, without the browser.

// A member keeps at most this many devices.
export const maxDevices = 5;

// The saved devices with this one added. An older copy of the same address is dropped, and the oldest go first.
export const mergeDevices = <T extends { endpoint: string }>(
  saved: T[],
  mine: T,
): T[] =>
  [...saved.filter((d) => d.endpoint !== mine.endpoint), mine].slice(
    -maxDevices,
  );

// Turns the public key text (URL-safe base64) into the bytes the browser asks for.
export function keyBytes(key: string) {
  const base64 = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(
    atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")),
    (c) => c.charCodeAt(0),
  );
}
