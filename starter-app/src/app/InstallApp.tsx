// Install-app support: catches the browser's install offer and shows install steps for each device.
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "../components/ui/sheet";

// The browser's install offer. Its prompt() method shows the install dialog.
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome?: string } | void>;
}

// Picks install steps that suit the user's phone, tablet or computer browser.
function instructions() {
  const agent = navigator.userAgent;
  if (
    /iPhone|iPad|iPod/.test(agent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
    return "Open this page in Safari. Tap Share, choose Add to Home Screen, then tap Add.";
  if (/Android/.test(agent))
    return "Open this page in Chrome. Tap the three dots and look for Install app or Add to Home screen. Confirm to add Crinkly.";
  if (/Macintosh/.test(agent) && /Safari/.test(agent) && !/Chrome/.test(agent))
    return "In Safari, open the File menu and choose Add to Dock. Select Add to save Crinkly.";
  return "Open this page in Chrome or Edge. Select the install icon in the address bar. In Chrome you can also choose Install page as app under Cast, save and share.";
}

// Capture the browser's one-use prompt while setup or sign-in is still loading.
export function useInstallApp() {
  const [mobile, setMobile] = useState(
    () => matchMedia("(max-width: 820px)").matches,
  );
  const [installed, setInstalled] = useState(
    () =>
      matchMedia("(display-mode: standalone)").matches ||
      !!(navigator as Navigator & { standalone?: boolean }).standalone,
  );
  const [offer, setOffer] = useState<InstallPrompt>();
  const [open, setOpen] = useState(false);

  // Listen for the install offer, the install finishing, and screen size changes.
  useEffect(() => {
    const narrow = matchMedia("(max-width: 820px)");
    const resize = () => setMobile(narrow.matches);
    const available = (event: Event) => {
      event.preventDefault();
      setOffer(event as InstallPrompt);
      setInstalled(false);
    };
    const installed = () => {
      setInstalled(true);
      setOffer(undefined);
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", installed);
    narrow.addEventListener("change", resize);
    return () => {
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", installed);
      narrow.removeEventListener("change", resize);
    };
  }, []);

  // The install button. It is hidden once the app is installed.
  const action = installed ? null : (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          className="installAction"
          type="button"
          variant="ghost"
          onClick={(event) => {
            if (!offer) return;
            event.preventDefault();
            setOffer(undefined);
            try {
              void offer
                .prompt()
                .then((result) => {
                  if (result?.outcome === "accepted") setInstalled(true);
                })
                .catch(() => setOpen(true));
            } catch {
              setOpen(true);
            }
          }}
        >
          <Download aria-hidden />
          Install app
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="communitySheet">
        <SheetTitle>Install app</SheetTitle>
        <SheetDescription>{instructions()}</SheetDescription>
        <SheetClose asChild>
          <Button>Got it</Button>
        </SheetClose>
      </SheetContent>
    </Sheet>
  );

  // The narrow-screen flag, plus the install button (null once installed).
  return { mobile, action };
}
