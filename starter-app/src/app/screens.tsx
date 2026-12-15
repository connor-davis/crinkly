// Re-exports the app screens from their own files, so existing imports from this path keep working.

// The app shell and the sign-in or role gate.
export { Shell } from "./Shell";
export { Access } from "./Access";

// The championship overview page.
export { Championship } from "./Championship";

// The public pages: bracket, schedule, rules, match details, TV view, and not-found page.
export {
  BoardPage,
  Cinema,
  FixturePage,
  Missing,
  RulesPage,
  SchedulePage,
} from "./PublicPages";
