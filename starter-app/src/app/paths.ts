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
