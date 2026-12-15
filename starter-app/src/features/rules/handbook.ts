// Schemas that check the rules handbook and rating guide data before they are shown.
import { z } from "zod";

// A fingerprint (SHA-256) of the approved rating guide. Any other HTML is refused.
// Only render the reviewed, self-contained document in the sandbox.
export const ratingGuideHash =
  "b86baf853ed6fa0c5ea79f72d2ad20de6c722a57b1e9928773aa89e43edebc34";

// A two-part row, such as a label and its value.
const pair = z.tuple([z.string().min(1), z.string().min(1)]);

// One chapter of the handbook: a title, a lead sentence, rows and numbered parts.
const chapter = z.strictObject({
  title: z.string().min(1),
  lead: z.string().min(1),
  rows: z.array(pair),
  parts: z.array(pair).min(1),
});

// The whole handbook. Staff get 4 chapters and organisers get 11. Text is sent as JSON.
export const handbook = z
  .strictObject({
    edition: z.enum(["staff", "organiser"]),
    pages: z
      .string()
      // Cap the size so an oversized document is refused early.
      .max(120000)
      .transform((text, ctx) => {
        // Read the JSON text. Bad JSON becomes a validation error, not a crash.
        try {
          return JSON.parse(text) as unknown;
        } catch {
          ctx.addIssue({ code: "custom", message: "Invalid handbook" });
          return z.NEVER;
        }
      })
      .pipe(z.array(chapter)),
  })
  // The chapter count must match the edition, so a short or padded handbook is refused.
  .refine(
    ({ edition, pages }) => pages.length === (edition === "staff" ? 4 : 11),
  );
