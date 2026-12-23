// Shared React contexts: the signed-in session and the live public scoreboard.
import { createContext } from "react";
import type { Profile } from "../features/account/Account";
import type { Role } from "./demo";
import { defaultFormat, type Format } from "../domain/format";
import { upcomingMonday } from "../domain/week";
import type { Match } from "./model";
import type { Tournament } from "./tournaments";

// Who is signed in, their role and profile, and whether the app is ready and installed. Shell fills it in.
export const session = createContext<{
  uid?: string;
  profile?: Profile;
  demo?: boolean;
  installed?: boolean;
  installError?: boolean;
  role?: Role;
  failed?: boolean;
  relisten?: () => void;
  ready: boolean;
}>({ ready: false });

// Live scoreboard state shared with the pages: matches, phase, and whether the data is cached or failed.
export const publicBoard = createContext<{
  matches?: Match[];
  name?: string;
  planRevision?: number;
  phase?: string;
  monday?: string;
  // The format of the selected tournament, or today's week when it has none.
  format: Format;
  pot?: number;
  series?: string;
  // The selected tournament's id (the featured one unless "?t=" names another), and every published tournament. Loaded is false until the first answer.
  tournament?: string;
  tournaments?: Tournament[];
  singleBoard?: boolean;
  loaded?: boolean;
  paused?: boolean;
  cached?: boolean;
  error?: boolean;
}>({ format: defaultFormat(upcomingMonday()) });
