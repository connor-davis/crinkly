// Shared React contexts: the signed-in session and the live public scoreboard.
import { createContext } from "react";
import type { Profile } from "../features/account/Account";
import type { Role } from "./demo";
import type { Match } from "./model";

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
  phase?: string;
  monday?: string;
  paused?: boolean;
  cached?: boolean;
  error?: boolean;
}>({});
