// The app's entry point: starts the router, sets page metadata and mounts the app.
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "./styles/style.css";
import { router } from "./router";
import { TooltipProvider } from "./components/ui/tooltip";

// The app lives under /app. Any other address is sent to the same path under /app.
if (!/^\/app(?:\/|$)/.test(location.pathname)) {
  location.replace(
    "/app" + location.pathname + location.search + location.hash,
  );
}

// Direct requests carry route-specific HTML. Clear public metadata on private
// transitions too, including a navigation served by the offline app shell.
function updateIndexing(path: string) {
  const isPublic =
    document.documentElement.dataset.indexPublic === "yes" &&
    ["/app/schedule", "/app/bracket"].includes(path);
  const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (robots) robots.content = isPublic ? "index, follow" : "noindex, nofollow";
  const canonical = document.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );
  const changed = canonical?.href !== location.origin + path;
  if (!isPublic) canonical?.remove();
  else {
    const link = canonical ?? document.createElement("link");
    link.rel = "canonical";
    link.href = location.origin + path;
    if (!canonical) document.head.append(link);
  }
  if (changed || !isPublic) {
    document
      .querySelectorAll(
        'script[type="application/ld+json"],meta[name="description"],meta[property="og:url"]',
      )
      .forEach((el) => el.remove());
  }
  document.title =
    (isPublic
      ? (path.endsWith("/bracket") ? "Tournament bracket" : "Match schedule") +
        " | "
      : "") + "Crinkly Waterfall Pool Championship";
}

// Set the page metadata for the first page load.
updateIndexing(location.pathname);

// Update the metadata again after every page change.
router.subscribe("onResolved", () => updateIndexing(location.pathname));

// Find the root element in index.html and mount the app into it.
const root = createRoot(document.getElementById("root")!);
root.render(
  <TooltipProvider>
    <RouterProvider router={router} />
  </TooltipProvider>,
);
