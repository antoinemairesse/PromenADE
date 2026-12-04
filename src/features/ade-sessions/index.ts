/**
 * The Sessions window: the agent sessions in Claude desktop's style. It stands beside
 * upstream's Agents window, and replaces it in the simple view.
 */
import { lazyComponent } from "@/ui";
import { registerToolWindow } from "@/workbench/contributions";

export const SESSIONS_TOOL_WINDOW = "promenade.sessions";

export function activate(): () => void {
  return registerToolWindow({
    id: SESSIONS_TOOL_WINDOW,
    title: "Sessions",
    icon: "agent-claude",
    anchor: "left",
    order: 4,
    component: lazyComponent(() => import("./SessionsView").then((m) => m.SessionsView)),
  });
}
