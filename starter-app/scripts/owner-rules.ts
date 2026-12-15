// Generate an isolated, fail-closed ruleset for the owner's rehearsal.
// The private access record survives first-time setup. It cannot be edited by clients.
export function ownerRules(source: string) {
  // Patterns to find in the source rules.
  const signedIn = /function signedIn\(\) \{[^}]*\}/;
  const publicRead = "allow get: if resource.data.published == true;";
  const publicList =
    "allow list: if resource.data.published == true && request.query.limit <= 50;";

  // Stops if the source rules do not look like the expected ones.
  if (
    !signedIn.test(source) ||
    !source.includes(publicRead) ||
    !source.includes(publicList) ||
    !source.includes("match /databases/{database}/documents {")
  )
    throw Error("Check trial rules against the current access model.");
  return source
    .replace(
      signedIn,
      `function signedIn() {
      return request.auth != null && request.auth.token.email_verified == true &&
        request.auth.token.firebase.sign_in_provider == 'google.com' &&
        request.auth.token.email == get(/databases/$(database)/documents/internal/access).data.ownerEmail;
    }`,
    )
    .replace(
      publicRead,
      "allow get: if (event == 'installation' || signedIn()) && resource.data.published == true;",
    )
    .replace(
      publicList,
      "allow list: if signedIn() && resource.data.published == true && request.query.limit <= 50;",
    )
    .replace("allow get: if true;", "allow get: if signedIn() || canProcess();")
    .replace(
      "allow list: if request.query.limit <= 50 || (canProcess() && request.query.limit <= 100);",
      "allow list: if (signedIn() && request.query.limit <= 50) || (canProcess() && request.query.limit <= 100);",
    )
    .replaceAll("/documents/", "/documents/trials/owner/")
    .replace(
      "match /databases/{database}/documents {",
      "match /databases/{database}/documents {\n    match /trials/owner {",
    )
    .trimEnd()
    .concat("\n}\n");
}
