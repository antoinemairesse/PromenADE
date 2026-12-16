/**
 * The dock shows integrations with their official coloured icon: tool windows registered by
 * upstream features get it here, without editing those features. Coloured SVGs keep their own
 * palette (`ui/icons.tsx`), so the icon only has to be a registered coloured one.
 */
import { hasIcon } from "@/ui";
import { registerToolWindow, useContributions } from "@/workbench/contributions";

type ToolWindows = Pick<ReturnType<typeof useContributions.getState>, "toolWindows">;

/** Tool window id → icon name. */
export const DOCK_ICONS: Readonly<Record<string, string>> = {
  // The Sessions window, in Claude's colours. Upstream's Agents window keeps its own icon: each
  // tool window has an icon of its own.
  "promenade.sessions": "agent-claude",
};

function apply(state: ToolWindows, icons: Readonly<Record<string, string>>) {
  for (const [id, icon] of Object.entries(icons)) {
    const tw = state.toolWindows.get(id);
    if (tw && tw.icon !== icon && hasIcon(icon)) registerToolWindow({ ...tw, icon });
  }
}

/** Keeps the dock icons applied whatever the order features register their tool windows in. */
export function installDockIcons(icons: Readonly<Record<string, string>> = DOCK_ICONS): () => void {
  apply(useContributions.getState(), icons);
  return useContributions.subscribe((state) => apply(state, icons));
}
