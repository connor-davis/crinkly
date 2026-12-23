// The privacy notice and terms of use pages. Shows the legal text and contact details.
import { hosted, notice, live, ownerTrial } from "../../app/firebase";
import { Card } from "../../components/ui/card";
import { Disclosure } from "../../components/Disclosure";
import { Button } from "../../components/ui/button";
import { termsVersion } from "../../domain/terms";
import { legalCopy, overview, regulator, regulatorContact } from "./legal-copy";

// The text is built once when the file loads. Every render reuses these lists.
const { privacy, terms } = legalCopy(notice, live, ownerTrial);

// The legal page. The same component serves the privacy notice and the terms page.
// Set termsPage to show the terms. Set embedded to hide the page heading.
export function Legal({
  termsPage = false,
  embedded = false,
}: {
  termsPage?: boolean;
  embedded?: boolean;
}) {
  return (
    <article className="settings">
      {!embedded && <h1>{termsPage ? "Terms of use" : "Privacy notice"}</h1>}
      <p>
        {termsPage
          ? "Terms version " + termsVersion
          : live && notice
            ? "Effective " + notice.effective
            : (hosted ? "Restricted rehearsal" : "Local testing") +
              " · 14 December 2026"}
      </p>
      <div className="settingsGrid">
        {!termsPage && (
          <Card className="settingPanel privacyContact">
            <h2>Privacy at a glance</h2>
            <p>
              {ownerTrial
                ? "This test is closed to players. Only the nominated organiser can see tournament records. Use fictional details."
                : overview}
            </p>
            <h3>Who is responsible</h3>
            <p>
              {notice?.operator ?? "The test organiser"} decides how Crinkly
              Pool Competition uses personal information.
            </p>
            {notice && (
              <address className="not-italic">
                <Button
                  className="w-fit"
                  onClick={() => {
                    if (notice)
                      window.location.href = "mailto:" + atob(notice.contact);
                  }}
                >
                  Email organiser
                </Button>
                <span>{notice.address}</span>
              </address>
            )}
            <p>
              {notice?.eligibility ??
                "Participation is limited to adults aged 18 or older."}
            </p>
            {!live && (
              <p>
                {ownerTrial
                  ? "The sections below also explain the planned player service."
                  : hosted
                    ? "This is a restricted rehearsal. Use fictional competition details."
                    : "This local test uses simulated accounts. Use fictional details. The policy describes the hosted service."}
              </p>
            )}
          </Card>
        )}
        {!termsPage && (
          <Card className="settingPanel privacyDetails">
            <h2>How we use your information</h2>
            {privacy.map(([title, body]) => (
              <Disclosure key={title} title={title}>
                <p>{body}</p>
              </Disclosure>
            ))}
          </Card>
        )}
        {(termsPage ? terms : []).map(([title, body]) => (
          <Card key={title} className="settingPanel">
            <h2>{title}</h2>
            <p>{body}</p>
          </Card>
        ))}
        <Card className="settingPanel">
          <h2>{termsPage ? "Further information" : "Privacy questions"}</h2>
          {!termsPage && (
            <>
              <p>
                For questions or concerns about personal information, contact
                the organiser using the details above.
              </p>
              <a className="textLink" href={regulator}>
                Lodge a POPIA complaint
              </a>
              <a
                href="https://firebase.google.com/support/privacy"
                target="_blank"
                rel="noopener noreferrer"
              >
                Firebase privacy and retention
              </a>
            </>
          )}
          <p>
            <a className="textLink" href="/guide/the-championship">
              Player rulebook
            </a>
            {" · "}
            <a
              className="textLink"
              href={termsPage ? "/privacy" : "/terms-of-use"}
            >
              {termsPage ? "Privacy notice" : "Terms of use"}
            </a>
          </p>
          <a className="textLink" href={regulatorContact}>
            Information Regulator complaints
          </a>
        </Card>
      </div>
    </article>
  );
}
