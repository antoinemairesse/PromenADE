/**
 * Simple view (model.ts): hides what is not used every day, keeps one tool window bar with the
 * Sessions window on it. Turned on and off from the foot of the left bar or the action Simple
 * View.
 */
import { registerActions } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { registerOverlay } from "@/workbench/contributions";
import { hideToolWindow, useToolWindowLayout } from "@/workbench/toolwindows/store";
import { KEPT_TOOL_WINDOWS, setSimpleView, simpleViewCss, useSimpleView } from "./model";
import { StripeTools } from "./StripeTools";

/** Closes the open tool windows the view does not keep (they stay one shortcut away). */
function closeOthers(): void {
  for (const id of Object.values(useToolWindowLayout.getState().visible))
    if (id && !(KEPT_TOOL_WINDOWS as readonly string[]).includes(id)) hideToolWindow(id);
}

function apply(on: boolean): void {
  if (on) {
    document.documentElement.dataset.adeSimple = "";
    closeOthers();
  } else {
    delete document.documentElement.dataset.adeSimple;
  }
}

export function activate(): () => void {
  const style = document.createElement("style");
  style.dataset.adeSimple = "";
  style.textContent = simpleViewCss({ search: tx("Search Everywhere"), settings: tx("IDE and Project Settings") });
  document.head.append(style);
  apply(useSimpleView.getState().on);
  const offView = useSimpleView.subscribe((s, prev) => {
    if (s.on !== prev.on) apply(s.on);
  });
  const disposers = [
    offView,
    registerOverlay({ id: "promenade.simpleView.tools", component: StripeTools }),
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
