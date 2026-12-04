/**
 * Simple view (model.ts): hides what is not used every day, keeps one tool window bar with the
 * Agents window on it. Turned on and off from the title bar or the action Simple View.
 */
import { registerActions } from "@/platform/actions";
import { registerTitleItem } from "@/workbench/contributions";
import { hideToolWindow, moveToolWindow, slotOfId, useToolWindowLayout } from "@/workbench/toolwindows/store";
import {
  AGENTS_WINDOW,
  KEPT_TOOL_WINDOWS,
  saveAgentsSlot,
  savedAgentsSlot,
  setSimpleView,
  simpleViewCss,
  useSimpleView,
} from "./model";
import { SimpleViewButton } from "./SimpleViewButton";

type Slot = Parameters<typeof moveToolWindow>[1];

/** Puts the Agents window on the left bar, remembering where it was. */
function agentsToLeft(): void {
  const slot = slotOfId(AGENTS_WINDOW);
  if (!slot || slot === "left") return;
  if (!savedAgentsSlot()) saveAgentsSlot(slot);
  moveToolWindow(AGENTS_WINDOW, "left");
}

/** Puts the Agents window back where it was before the view. */
function agentsBack(): void {
  const slot = savedAgentsSlot();
  saveAgentsSlot(null);
  if (slot && slotOfId(AGENTS_WINDOW) === "left") moveToolWindow(AGENTS_WINDOW, slot as Slot);
}

/** Closes the open tool windows the view does not keep (they stay one shortcut away). */
function closeOthers(): void {
  for (const id of Object.values(useToolWindowLayout.getState().visible))
    if (id && !(KEPT_TOOL_WINDOWS as readonly string[]).includes(id)) hideToolWindow(id);
}

function apply(on: boolean): void {
  if (on) {
    document.documentElement.dataset.adeSimple = "";
    closeOthers();
    agentsToLeft();
  } else {
    delete document.documentElement.dataset.adeSimple;
    agentsBack();
  }
}

export function activate(): () => void {
  const style = document.createElement("style");
  style.dataset.adeSimple = "";
  style.textContent = simpleViewCss();
  document.head.append(style);
  apply(useSimpleView.getState().on);
  const offView = useSimpleView.subscribe((s, prev) => {
    if (s.on !== prev.on) apply(s.on);
  });
  // Each project loads its own layout: the Agents window moves again in it.
  const offLayout = useToolWindowLayout.subscribe((s, prev) => {
    if (s.layoutLoads !== prev.layoutLoads && useSimpleView.getState().on) agentsToLeft();
  });
  const disposers = [
    offView,
    offLayout,
    registerTitleItem({
      id: "promenade.simpleView",
      align: "right",
      priority: 2,
      title: "Simple View",
      component: SimpleViewButton,
    }),
    registerActions([
      {
        id: "promenade.simpleView.toggle",
        title: "Simple View",
        description:
          "Shows only what is used every day: files, Git, the review and the agents on one bar, Claude's usage, the project and branch.",
        category: "View",
        icon: "layout",
        keywords: ["simple", "minimal", "clean", "zen", "focus", "layout"],
        toggled: () => useSimpleView.getState().on,
        run: () => setSimpleView(!useSimpleView.getState().on),
      },
    ]),
  ];
  return () => {
    disposers.reverse().forEach((d) => d());
    style.remove();
    delete document.documentElement.dataset.adeSimple;
  };
}
