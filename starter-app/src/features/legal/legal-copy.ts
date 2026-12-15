// The privacy and terms text shown to players, written as plain data.
import type { releaseNotice } from "../../app/target";
import type { z } from "zod";

// The notice shape published by the organiser, taken from the release schema.
export type PublicNotice = z.infer<typeof releaseNotice>;

// The official complaints page for privacy problems in South Africa.
export const regulator = "https://eservices.inforegulator.org.za/services.aspx";

// The Information Regulator contact page, for general questions.
export const regulatorContact = "https://inforegulator.org.za/contact-us/";

// A short summary shown at the top of the privacy notice.
export const overview =
  "You can play under a nickname. Anyone can see your tournament name, match times and results once the draw is published. Your email, photo, individual cash records and private ratings stay off the public pages.";

// Builds the privacy and terms lists. Some wording changes for test events or live releases.
export function legalCopy(
  notice: PublicNotice | null,
  live: boolean,
  ownerTrial: boolean,
) {
  // Privacy sections, each a title and its text. The pages show them as panels.
  const privacy = [
    [
      "Accounts and Google sign-in",
      "Google supplies a verified email, account identifier and available profile details. Firebase uses these and technical details such as IP address, device and browser information to authenticate you, deliver the service and prevent abuse. Google handles passwords and recovery. A display name and profile photo are optional. Organisers can see your account, photo and access role.",
    ],
    [
      "Entering and playing",
      "We use the details you enter to arrange the draw. To compete, supply a public name, availability, Friday commitment and age confirmation. You can use a nickname. Without these details we cannot offer you a place. Officials record attendance, results, frame margins, incidents and R100 cash receipts or refunds. We do not ask for card details. Other players may report incidents or request swaps involving you. Attendance warnings are private to you and the organisers, can be corrected, and never cause an automatic ban.",
    ],
    [
      "Who sees your information",
      ownerTrial
        ? "Only the nominated organiser can access this test tournament. Its records stay separate from future competitions. The sign-in page and setup status are public. Use fictional players, fees and incidents only."
        : "Anyone can see public names, match times, scores and results in the bracket and schedule. These pages may appear in searches. Members see the Top 10 by tournament wins and the total prize pot. Staff see the information needed to run each night. Organisers can review private ratings, requests, incidents, receipts and audit records. Swap partners see the proposed exchange and decision.",
    ],
    [
      "Fair draws and human review",
      "We process entries to provide the competition you request, run a fair draw, keep accounts secure and resolve disputes. Private ratings use eligible frames and help balance opponents after priority and availability checks. An organiser approves the draw and rating review. An organiser or a staff member on duty can approve a played result. Ask for a human review if a record or decision looks wrong. Absences, vacancies and byes do not change ratings.",
    ],
    [
      "Optional WhatsApp group",
      "Opening an invite takes you to WhatsApp. If you join, group members may see your number, profile details and messages. WhatsApp applies its own privacy terms. You can leave at any time without losing your tournament place. Crinkly does not collect your phone number through this button or use your entry for advertising.",
    ],
    [
      "Where information goes",
      "Google Firebase provides hosting, sign-in and database services. A background service on a server managed by the organiser reads submitted requests and the competition records needed to check them. It records the outcome in Firestore. Google may process information in the locations described in its current service documentation. Contact the organiser for details about service providers and data handling.",
    ],
    [
      "Retention and your device",
      (notice?.retention ??
        "The test organiser reviews records annually and deletes or anonymises unneeded records within 12 months, subject to dispute or legal holds.") +
        " Signing out does not delete an account. Google may take up to 180 days to remove authentication data from its systems and backups after account deletion. Your device may store app files, a sign-in session, tutorial preferences and public scores. Sign out on shared devices.",
    ],
    [
      "Security and incidents",
      "Access rules limit what each role can read or change. Officials should record only the facts needed for a decision. Please avoid including ID numbers, medical information or unrelated personal details in incident notes. Report suspected exposure promptly. If we reasonably believe someone obtained unauthorised access to personal information, we will assess the incident and contact affected people and relevant authorities when appropriate.",
    ],
    [
      "Your rights",
      "You can ask whether we hold information about you, request access, correct inaccuracies, or ask us to restrict or delete records. You may object to processing on grounds relating to your circumstances, where applicable. You may withdraw consent for optional use. This does not undo processing that already took place.",
    ],
    [
      "Make a request",
      "Contact the organiser by email or in writing at the address above. Include the account or tournament and what you would like changed. We may check your identity and will explain the outcome. Never send a password. You can edit your profile or remove a photo under My account.",
    ],
  ];

  // Terms sections. The first one depends on whether this is a live release.
  const terms = [
    live && notice
      ? ["Entry conditions", notice.eligibility]
      : [
          "Test events",
          "Use this version to rehearse a tournament. It creates no real seat reservation, cash receipt, debt or prize entitlement. Use synthetic details only. Sign out when you finish.",
        ],
    [
      "Account responsibilities",
      "Keep your Google account secure. Use your own account. Do not impersonate another person, bypass role restrictions, falsify results or enter another person’s private information. Report a compromised account to the operator.",
    ],
    [
      "Entry and play",
      "An application is subject to availability, the approved draw and confirmation. A reserve place does not guarantee play. Check the schedule and the playing rules for deadlines, check-in, forfeits, scoring and Friday progression. All times use Johannesburg local time.",
    ],
    [
      "Cash, refunds and prizes",
      "The entry fee is R100 in cash. A verified prepayment counts once. A replaced withdrawal or cancellation before play qualifies for a refund. Other confirmed fees are retained, with exceptions referred for review. If an event is abandoned, paid attendees choose a manual refund or a R100 credit with priority in the next competition; no-shows receive refunds without priority in that event. Prize projections depend on retained entries. Refunds, credits and payouts are manual.",
    ],
    [
      "Corrections and disputes",
      "A provisional score can change. Raise errors promptly with the official at the table. Organisers review outstanding incidents and disputed payments before completing the event. If an event is abandoned, paid attendees choose a manual refund or a R100 credit with priority in the next competition. No-shows receive refunds without priority in that abandoned event. Attendance warnings are private, correctable and never create an automatic ban. Absences, vacancies and byes do not change ratings.",
    ],
  ];

  // Hand both lists back so the page can render them.
  return { privacy, terms };
}
