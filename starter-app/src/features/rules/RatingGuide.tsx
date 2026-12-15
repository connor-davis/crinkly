// The ratings guide panel for organisers. It shows the guide only after its hash is checked.
import { useState, useEffect } from "react";
import { BookOpen } from "lucide-react";
import { z } from "zod";
import { useRecord } from "../../app/firebase";
import { digest } from "../../processor/requests";
import { handbookPath } from "../../app/paths";
import { Button } from "../../components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "../../components/ui/sheet";
import { ratingGuideHash } from "./handbook";

// The stored guide record. It must be the ratings edition and carry an HTML page.
const guide = z.strictObject({
  edition: z.literal("ratings"),
  html: z.string().max(300000),
});

// Loads the guide record and loads it into the frame only after the hash matches.
function GuideContent() {
  const record = useRecord(handbookPath("ratings"), guide);
  const html = record?.value?.html;

  // The checked HTML. Undefined means the check is still running. An empty string means it failed.
  const [checked, setChecked] = useState<string>();

  // Hash the HTML and compare it with the approved value. Keep only the latest result.
  useEffect(() => {
    let active = true;
    setChecked(undefined);
    if (html)
      void digest(html)
        .then((hash) => {
          if (active) setChecked(hash === ratingGuideHash ? html : "");
        })
        .catch(() => {
          if (active) setChecked("");
        });
    return () => {
      active = false;
    };
  }, [html]);

  // Show an error or a waiting message first. The frame only opens for verified HTML.
  if (record?.error || checked === "")
    return (
      <p className="p-5" role="alert">
        The verified guide is unavailable. Close the guide and retry when
        connected.
      </p>
    );
  if (!html || html !== checked || record?.cached)
    return (
      <p className="p-5" role="status">
        Checking the organiser guide…
      </p>
    );
  return (
    <iframe
      title="Interactive ratings guide"
      className="w-full min-h-0 flex-1 border-0"
      sandbox="allow-scripts allow-modals"
      referrerPolicy="no-referrer"
      srcDoc={html}
    />
  );
}

// The button and side sheet that open the ratings guide. Only organisers see this.
export function RatingGuide() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="outline">
          <BookOpen /> How ratings work
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-[min(94vw,1050px)] gap-0">
        <SheetHeader className="border-b border-black pr-14">
          <SheetTitle>Ratings guide</SheetTitle>
          <SheetDescription>
            Interactive examples · Organisers only
          </SheetDescription>
        </SheetHeader>
        <GuideContent />
      </SheetContent>
    </Sheet>
  );
}
