import { Link } from '@tanstack/react-router'
import { Card } from './components/ui/card'
const privacy = [
  [
    'Who runs this version',
    'This is a local test of Crinkly Waterfall. The person running the test computer controls the records. Use fictional details and a unique test password. Anyone with access to the emulators or demo accounts can inspect test data.',
  ],
  [
    'Account and sign-in',
    'Your email, account ID and authentication records support sign-in, verification, recovery and access control. Your profile name and picture are optional. Your device creates an optional passkey. The checker stores its credential ID, public key, counter and account link. Fingerprints, face scans and private keys stay on your device or with your passkey provider.',
  ],
  [
    'Tournament information',
    'You can watch without an account. To enter we need an approved display name, available times and Friday availability. Without these details we cannot allocate a place. Staff record attendance, cash received and frames. Organisers reconcile results, exceptions and the prize pot. The checker records the action, account and time to review disputes and prevent duplicate changes.',
  ],
  [
    'Who can see what',
    'Spectators and TV viewers can see the tournament name, public player labels, fixtures, progress, scores and results. These may be photographed or shared. Use a nickname if you prefer. Organisers can see member emails and roles. Staff see the match desk, attendance and fee status. Private profile pictures, sign-in addresses and individual cash records stay off the public board.',
  ],
  [
    'Storage and retention',
    'This build uses local Firebase emulators. Records normally disappear when the emulator session ends. Local diagnostic logs, exported data and test screenshots can remain on the operator’s computer until removed. The app uses session storage for sign-in and may cache static files on your device. Sign out on shared devices. No advertising trackers or online payment processor are used.',
  ],
  [
    'Access, corrections and objections',
    'You can change your profile in My account. For a copy of your information, a correction to a result, an objection or a deletion request, contact the person running this test. They may need to confirm your identity. Removing profile details does not rewrite tournament history. You may also complain to the South African Information Regulator.',
  ],
  [
    'Before public registration',
    'Live registration is closed. Before collecting real details the operator must identify the responsible party, physical address and privacy contact, confirm the legal grounds for each purpose, specify retention periods, recipients and any cross-border processing, and publish the applicable policy for minors.',
  ],
]
const terms = [
  [
    'Local testing',
    'Use this version to rehearse a tournament. It creates no real seat reservation, cash receipt, debt or prize entitlement. Use synthetic details only. Sign out when you finish.',
  ],
  [
    'Account responsibilities',
    'Keep passwords, verification links and setup codes private. Use your own account. Do not impersonate another person, bypass role restrictions, falsify results or enter another person’s private information. Report a compromised account to the operator.',
  ],
  [
    'Entry and play',
    'An application is subject to availability, the approved draw and confirmation. A reserve place does not guarantee play. Check the schedule and the playing rules for deadlines, check-in, forfeits, scoring and Friday progression. All times use Johannesburg local time.',
  ],
  [
    'Cash, refunds and prizes',
    'The entry fee is R100 in cash. A verified prepayment counts once. A replaced withdrawal or cancellation before play qualifies for a refund. Other confirmed fees are retained, with exceptions referred for review. Prize projections depend on retained entries. Refunds and payouts are manual.',
  ],
  [
    'Corrections and disputes',
    'A provisional score can change. Raise errors promptly with the official at the table. Organisers review outstanding incidents and disputed payments before completing the event. Nothing in these terms removes rights provided by applicable law.',
  ],
]
export function Legal({ termsPage = false }: { termsPage?: boolean }) {
  return (
    <article className="settings">
      <h1>{termsPage ? 'Terms of use' : 'Privacy notice'}</h1>
      <p>Local testing · 14 December 2026</p>
      <div className="settingsGrid">
        {(termsPage ? terms : privacy).map(([title, body]) => (
          <Card key={title} className="settingPanel">
            <h2>{title}</h2>
            <p>{body}</p>
          </Card>
        ))}
        <Card className="settingPanel">
          <h2>Further information</h2>
          <Link to="/rules">Playing rules</Link>
          <Link to={termsPage ? '/privacy' : '/terms'}>
            {termsPage ? 'Privacy notice' : 'Terms of use'}
          </Link>
          <a href="https://www.gov.za/documents/protection-personal-information-act">
            Protection of Personal Information Act
          </a>
          <a href="https://inforegulator.org.za/complaints/">
            Information Regulator complaints · 010 023 5200
          </a>
        </Card>
      </div>
    </article>
  )
}
