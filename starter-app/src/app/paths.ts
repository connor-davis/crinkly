// The database paths for records that belong to the whole club, not to one tournament.
// Keeping them in one place means a path is never typed out twice.

// The folder of member profiles. Each one holds a role, email, name and picture.
export const membersPath = "members";

// One member's profile.
export const memberPath = (uid: string) => membersPath + "/" + uid;

// One player's private money statement.
export const statementPath = (uid: string) => "statements/" + uid;

// The folder of no-show warnings.
export const warningsPath = "noShowWarnings";

// One handbook, such as the staff, organiser or ratings edition.
export const handbookPath = (edition: string) => "handbooks/" + edition;

// The club invite code that the organiser sets.
export const communityPath = "club/community";

// The club ratings table and the top ten board.
export const ratingsPath = "club/ratings";
export const topTenPath = "club/topTen";

// The private state of one tournament. Only the worker reads it.
export const tournamentPath = (tid: string) => "tournaments/" + tid;

// The public board of one tournament.
export const boardPath = (tid: string) => "publicCompetitions/" + tid;

// The folder that holds the per-tournament records, such as entries and views.
export const eventPath = (tid: string) => "events/" + tid;

// The archive of one finished tournament.
export const historyPath = (tid: string) => "history/" + tid;

// The registration dates of one tournament.
export const registrationPath = (tid: string) => "registrationWindows/" + tid;

// The record the worker keeps for the last operation it saved. Rules use it to find that operation.
export const controlPath = "club/control";

// The audit record of one club-wide operation, such as a role change.
export const clubAuditPath = (id: string) => "clubAudit/" + id;

// The record of the one removal that is running now. It names the person and the operation that began it.
export const erasurePath = "club/erasure";

// The audit record of one finished removal. It holds no personal details.
export const erasureAuditPath = (id: string) => "erasureAudit/" + id;

// One member's saved devices for web push. Only the member and the worker use it.
export const subscriptionPath = (uid: string) => "pushSubscriptions/" + uid;

// The folder of one member's alerts, newest kept first. The worker writes it and the member reads it.
export const inboxPath = (uid: string) => "inbox/" + uid + "/messages";
