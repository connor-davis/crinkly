// Saves the login details for a device, so it stays signed in using a file on disk.
import {
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
  unlinkSync,
} from "node:fs";

// The file path where the device login is kept.
const device = "/device/identity.json";

// Node has no browser storage. Only the Firebase Auth SDK uses this single-user
// persistence adapter. The dedicated device volume is private to this service.
export class DevicePersistence {
  static type = "LOCAL" as const;
  readonly type = DevicePersistence.type;
  async _isAvailable() {
    return true;
  }

  // Reads a saved value, but only if the key matches.
  async _get(key: string) {
    if (!existsSync(device)) return null;
    const record = JSON.parse(readFileSync(device, "utf8"));
    return record.key === key ? record.value : null;
  }

  // Saves only the signed-in user record. Writes to a temp file first, then swaps it in.
  async _set(key: string, value: unknown) {
    if (!key.startsWith("firebase:authUser:")) return;
    writeFileSync(device + ".tmp", JSON.stringify({ key, value }), {
      mode: 0o600,
    });
    renameSync(device + ".tmp", device);
  }

  // Deletes the saved login file if it holds this key.
  async _remove(key: string) {
    if (await this._get(key)) unlinkSync(device);
  }
  _addListener() {}
  _removeListener() {}
}
