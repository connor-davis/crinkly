// Checks a backup archive from the command line, or restores it to the emulator.
import { verifyFile } from "./recover-backup";

// Reads the action, archive path and key path from the command line.
const [action, file, key] = process.argv.slice(2);

// Stops early if the action or paths are missing or wrong.
if (!["verify", "restore-emulator"].includes(action) || !key || !file)
  throw Error("Expected verify or restore-emulator, archive path and key path");

// Runs the check or restore and reports a plain error if it fails.
verifyFile(file, key, action === "restore-emulator").catch(() => {
  console.error(
    "Could not verify or restore. Inspect the archive, key and target.",
  );
  process.exitCode = 1;
});
