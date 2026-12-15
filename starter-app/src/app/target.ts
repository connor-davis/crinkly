// Checks that a build points at the right Firebase project before it ships.
import { z } from "zod";

// A throwaway test project. Its name must start with "crinkly-test-".
export const rehearsalTarget = z.object({
  projectId: z.string().regex(/^crinkly-test-[a-z0-9][a-z0-9-]{2,15}[a-z0-9]$/),
});

// The real, public project. Demo and test projects are refused here.
export const releaseTarget = z.object({
  projectId: z
    .string()
    .regex(/^(?!demo-|crinkly-test-)[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  // Firebase web keys always look like "AIza" plus 35 characters.
  apiKey: z.string().regex(/^AIza[\w-]{35}$/),
  // Firebase web app IDs look like "1:<number>:web:<hex>".
  appId: z.string().regex(/^1:\d+:web:[\da-f]+$/i),
});

// One line of the public notice: 2 to 700 characters, trimmed.
const field = z.string().trim().min(2).max(700);

// The operator details shown on the privacy and terms pages.
// Strict: any extra, unexpected field makes the release fail.
export const releaseNotice = z.strictObject({
  operator: field,
  address: field,
  contact: z.email(),
  retention: field,
  eligibility: field,
  effective: z.iso.date(),
});

// The public web address for a Firebase project.
export function webTarget(projectId: string) {
  return "https://" + projectId + ".web.app";
}
