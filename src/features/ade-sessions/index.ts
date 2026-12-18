/**
 * The Sessions window: the agent sessions in Claude desktop's style. It stands beside
 * upstream's Agents window, and replaces it in the simple view.
 */
import { lazyComponent } from "@/ui";
import { registerToolWindow } from "@/workbench/contributions";
import { trackCosts } from "./costLedger";

export const SESSIONS_TOOL_WINDOW = "promenade.sessions";

export function activate(): () => void {
  // Claude desktop's sidebar has no header: the window is opened and closed from its button.
  const style = document.createElement("style");
  style.dataset.adeSessions = "";
  style.textContent = `[data-toolwindow="${SESSIONS_TOOL_WINDOW}"] > header { display: none; }`;
  document.head.append(style);
  const off = registerToolWindow({
    id: SESSIONS_TOOL_WINDOW,
    title: "Sessions",
    icon: "agent-claude",
    anchor: "left",
    order: 4,
    component: lazyComponent(() => import("./SessionsView").then((m) => m.SessionsView)),
  });
  const untrack = trackCosts();
  return () => {
    off();
    untrack();
    style.remove();
  };
}
