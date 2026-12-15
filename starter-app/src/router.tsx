// Creates the router: the list of pages, the /app base path and the error screen.
import { createRouter } from "@tanstack/react-router";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
// Built from the files in src/routes by the TanStack router plugin. Do not edit.
import { routeTree } from "./routeTree.gen";

// Shown when a page fails to open. The user can reload it.
function PageUnavailable() {
  // Reload a failed lazy import from a fresh document. Never resubmit a form.
  return (
    <Card className="settingPanel mx-auto my-8 w-full max-w-lg" role="alert">
      <h1>This page couldn’t open</h1>
      <p>
        Check your connection, then reload the page. If you submitted a change,
        check its status before trying again.
      </p>
      <Button type="button" onClick={() => window.location.reload()}>
        Reload page
      </Button>
    </Card>
  );
}

// The router for the whole app. It uses the page tree built from src/routes.
export const router = createRouter({
  basepath: "/app",
  defaultErrorComponent: PageUnavailable,
  routeTree,
  scrollRestoration: true,
  scrollToTopSelectors: ["#page-viewport"],
});

// Tells TanStack Router the type of this router, so links and paths are checked.
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
