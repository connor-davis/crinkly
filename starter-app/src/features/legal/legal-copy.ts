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
      "We use the details you enter to arrange the draw. To compete, supply a public name, availability, knockout-day commitment and age confirmation. You can use a nickname. Without these details we cannot offer you a place. For each entry, we record when you entered and which version of the terms you accepted. We record day-before answers and reserve check-ins. Officials record attendance, results, frame margins, incidents and entry-fee receipts or refunds. We do not ask for card details. Other players may report incidents or request swaps involving you. Attendance warnings are private to you and the organisers, can be corrected, and never cause an automatic ban.",
    ],
    [
      "Who sees your information",
      ownerTrial
        ? "Only the nominated organiser can access this test tournament. Its records stay separate from future competitions. The sign-in page and setup status are public. Use fictional players, fees and incidents only."
        : "Anyone can see public names, match times, scores, results, sponsors, prize pools and series standings. These pages may appear in searches. Members see the Top 10 by tournament wins. Staff see the information needed to run each night. Organisers can review private ratings, requests, incidents, receipts and audit records. Swap partners see the proposed exchange and decision.",
    ],
    [
      "Fair draws and human review",
      "We process entries to provide the competition you request, run a fair draw, keep accounts secure and resolve disputes. Private ratings use eligible frames and help balance opponents after priority and availability checks. An organiser approves the draw and rating review. An organiser or a staff member on duty can approve a played result. The app releases unanswered first-round places, seats reserves and settles absences automatically after the published deadlines. Ask for a human review if a record or decision looks wrong. Absences, vacancies and byes do not change ratings.",
    ],
    [
      "Alerts and optional notifications",
      "Alerts keeps up to 100 private inbox messages for your account. Each holds a title, body, app link, time and read status. They cover day-before checks, reserve places, refunds and series prizes. When you enter, the app may ask to send match reminders. You can decline and still enter. If you allow phone notifications, we store up to five device push subscriptions. Each holds a delivery endpoint, encryption keys and creation time. Your account and the organiser's service can read these private subscriptions. It sends through your browser's push provider. You can turn notifications off in your browser or phone settings. Account removal deletes your saved subscriptions and inbox messages. Signing out alone does not delete them.",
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
        " Signing out does not delete an account. Google may take up to 180 days to remove authentication data from its systems and backups after account deletion. Your device may store app files, a sign-in session, tutorial preferences and public scores. Staff stay signed in on a device until they sign out. Sign out on shared devices.",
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
      "Contact the organiser by email or in writing at the address above. Include the account or tournament and what you would like changed. We may check your identity and will explain the outcome. Never send a password. You can edit your profile, remove a photo or ask to remove your details under My account. An organiser reviews removal requests.",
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
      "You must agree to these terms and the player rulebook each time you enter. An application is subject to availability, the approved draw and confirmation. A reserve place does not guarantee play. The organiser sets each tournament's places, dates, times and race lengths. Check the schedule and playing rules before entering. Answer the day-before check by the published deadline, 20:00 by default. Unanswered first-round places can pass to reserves. All times use Johannesburg local time.",
    ],
    [
      "Prepaid fees and no-shows",
      "The venue keeps your full prepaid entry fee if you do not answer the day-before check for your qualifier by the deadline, or if you confirm and do not show up. The fee does not go into the prize pot. To request a refund, tap “I can't make it” in the app from noon until the published deadline (normally 20:00) the day before your qualifier. The organiser approves or declines the request and pays any refund by hand. Unpaid no-shows owe nothing.",
    ],
    [
      "Payments and cancellations",
      "The organiser sets the entry fee, venue cut and prize split. The defaults are R100, 0% and 70/30. A verified prepayment counts once. A cancellation before play refunds held fees. If the organiser stops an event for good after play has started, every paid player still in gets a full refund. Players already knocked out do not. The organiser decides if the venue keeps their fees or if the fees, less the venue cut, go to the prize fund for a later event. No prizes are paid. On abandonment (an empty final), paid attendees choose a refund or credit worth what they paid, with next-event priority. Other held fees are refunded without priority; fees already kept by the bar stay there. A credit must cover the later entry fee. Refunds and payouts are manual.",
    ],
    [
      "Prizes, sponsors and series",
      "The published split can cover 1st–5th. Semi-final losers share the 3rd and 4th shares; quarter-final losers share 5th. Prizes use whole entry fees, or whole rand for free entry. One fee covers every round. Each week in a series has the same entry fee. We split whole fees by percentage, then give spare fees to the largest fractional shares, higher places first on ties. Equal places stay equal. Any balance stays in the prize fund. The organiser can add it to a future pot after sponsor multipliers. A walkover final keeps the split; an empty final pays no prizes. Sponsor multipliers apply after the venue cut, then sponsor cash is added. Item offers show the item, count and place. Series weeks roll over their prize pools and numbered item offers, with one payout at the end. Standings use wins, then frame difference; ties share. Byes and walkovers count as wins without frames. The organiser allocates shared items and series-wide offers by hand.",
    ],
    [
      "Corrections and disputes",
      "A provisional score can change. Raise errors promptly with the official at the table. Organisers review outstanding incidents and disputed payments before completing the event. Walkovers, vacancies and byes settle automatically ten minutes after check-in closes. Raise any check-in errors with staff before automatic settlement. An organiser cannot undo an automatically settled result. Attendance warnings are private, correctable and never create an automatic ban. Absences, vacancies and byes do not change ratings.",
    ],
  ];

  // Hand both lists back so the page can render them.
  return { privacy, terms };
}
