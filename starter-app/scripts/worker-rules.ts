// Builds the security rules that let the background workers read the queue.
// The owner rehearsal is namespaced. Production processes the live queue only.
import { ownerRules } from "./owner-rules";

// Builds the rules for the test worker, which covers the timetable and test projects.
export function workerRules(source: string) {
  return processor(
    backupAccess(source),
    "['demo-crinkly-timetable','demo-crinkly-test']",
  );
}

// Builds the rules for the live production worker.
export function productionProcessorRules(source: string) {
  return processor(backupAccess(source), "['crinkly-pool-competition']");
}

// Builds the rules for the owner rehearsal, using the test or live project.
export function ownerProcessorRules(source: string, emulator = false) {
  const audience = emulator
    ? "demo-crinkly-owner-trial"
    : "crinkly-pool-competition";
  return ownerRules(processor(source, "['" + audience + "']"));
}

// The device is a read-only, separately revocable Firebase Auth account.
// Use only the application collections. Rehearsals and other projects stay out.
function backupAccess(source: string) {
  // The line that marks where the backup rules go.
  const anchor = "    function canProcess()";

  // Stops if the anchor line is not found exactly once.
  if (source.split(anchor).length !== 2) throw Error("Review backup rules");
  return source.replace(
    anchor,
    `    function backupReader() {
      return request.auth != null &&
        request.auth.uid == 'crinkly-production-backup' &&
        request.auth.token.firebase.sign_in_provider == 'custom' &&
        request.auth.token.get('crinklyBackup',false) == true &&
        get(/databases/$(database)/documents/internal/backup).data.enabled == true &&
        get(/databases/$(database)/documents/internal/backup).data.uid == request.auth.uid;
    }
    function backupPage() {
      return request.query.limit <= 40 && backupReader();
    }
    match /tournaments/{id} { allow list: if backupPage(); }
    match /series/{id} { allow list: if backupPage(); }
    match /publicSeries/{id} { allow list: if backupPage(); }
    match /clubAudit/{id} { allow list: if backupPage(); }
    match /erasureAudit/{id} { allow list: if backupPage(); }
    match /publicCompetitions/{id} { allow list: if backupPage(); }
    match /registrationWindows/{id} { allow list: if backupPage(); }
    match /requests/{id} { allow list: if backupPage(); }
    match /operations/{id} { allow list: if backupPage(); }
    match /history/{id} { allow list: if backupPage(); }
    match /advanceReceipts/{id} { allow list: if backupPage(); }
    match /members/{id} { allow list: if backupPage(); }
    match /statements/{id} { allow list: if backupPage(); }
    match /noShowWarnings/{id} { allow list: if backupPage(); }
    match /handbooks/{id} { allow list: if backupPage(); }
    match /club/{id} { allow list: if backupPage(); }
    match /events/{tid}/{collectionId}/{id} {
      allow list: if collectionId in ['applications','entries','views','duties'] && backupPage();
    }
    match /events/{tid}/weeks/{week}/audit/{id} { allow list: if backupPage(); }
` + anchor,
  );
}

// Swaps the browser-only worker grant for a processor grant, limited to the given projects.
function processor(source: string, audiences: string) {
  // Finds the original worker grant, which must appear exactly once.
  const browser = /function canProcess\(\)\s*\{\s*return organiser\(\);\s*\}/g;

  // Stops if the original grant is missing, repeated, or the owner trial is present.
  if (source.match(browser)?.length !== 1 || source.includes("/trials/owner/"))
    throw Error("Review the worker grant against the selected rules.");

  // Writes the new processor grant in place of the old one.
  return source.replace(
    browser,
    `function canProcess() {
      return request.auth != null &&
        request.auth.token.aud in ${audiences} &&
        request.auth.token.firebase.sign_in_provider == 'custom' &&
        request.auth.token.get('crinklyProcessor',false) == true &&
        get(/databases/$(database)/documents/internal/processor).data.enabled == true &&
        get(/databases/$(database)/documents/internal/processor).data.uid == request.auth.uid;
    }
    // No human membership, role, handbook, profile list or community access.
    // Publishing still requires the original pending action and member grant.
    match /internal/processor { allow get: if canProcess(); }
    match /publicCompetitions/{tid} { allow get: if canProcess(); }
    match /club/control { allow get: if canProcess(); }
    match /clubAudit/{id} { allow get: if canProcess(); }
    match /requests/{uid} { allow get: if canProcess(); }
    match /operations/{id} { allow get: if canProcess(); }
    match /advanceReceipts/{key} { allow get: if canProcess(); }
    match /members/{uid} { allow get: if canProcess(); }
    match /events/{tid}/weeks/{week}/audit/{id} { allow get: if canProcess(); }
    match /events/{tid}/views/prizes { allow get: if canProcess(); }
    match /club/ratings { allow get: if canProcess(); }`,
  );
}
