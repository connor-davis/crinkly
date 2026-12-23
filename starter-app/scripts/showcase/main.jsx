import { Opening, UpdatePrompt } from "../../src/app/AppStatus";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "../../src/styles/style.css";
import { router } from "../../src/router";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import { switchRole, setBlank } from "./mock";
import { records } from "./fixtures";
let root;
const app = document.getElementById("root");
window.showRole = (role) => parent.setRole(role);
const draw = () => {
  root = createRoot(app);
  root.render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  );
};
window.jump = (role, path, empty = false) => {
  root?.unmount();
  if (path.startsWith("/?preview=")) {
    parent.moved("/app" + path);
    root = createRoot(app);
    const back = () => window.jump(role, "/");
    root.render(
      path.endsWith("opening") ? (
        <Opening />
      ) : (
        <UpdatePrompt
          open
          onOpenChange={back}
          update={async () => {
            back();
            parent.hint("Update simulated. No installation was changed.");
          }}
        />
      ),
    );
    return;
  }
  records["publicCompetitions/installation"].ready = path !== "/setup";
  switchRole(role);
  setBlank(empty);
  router.history.push("/app" + path);
  void router.load();
  draw();
};
router.subscribe("onResolved", () =>
  parent.moved(router.history.location.href),
);
document.addEventListener(
  "click",
  (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    const dest = {
      "/": "/",
      "/privacy": "/privacy",
      "/terms-of-use": "/terms",
      "/guide/the-championship": "/rules",
    }[href];
    if (dest) {
      e.preventDefault();
      router.history.push("/app" + dest);
    }
    if (/^(https?:|mailto:)/.test(href)) {
      e.preventDefault();
      parent.hint("External links are disabled in this offline preview.");
    }
  },
  true,
);
window.jump("player", "/");
parent.ready();
