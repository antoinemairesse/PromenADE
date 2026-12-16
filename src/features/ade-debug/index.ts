/**
 * Debug mode (recorder.ts): records what makes the IDE slow or heavy while it is on, shown live
 * on the debug page and in the status bar, and copied as a report to send.
 */
import { registerActions } from "@/platform/actions";
import { writeClipboardText } from "@/platform/clipboard";
import { lazyComponent } from "@/ui";
import { registerEditorKind, registerStatusItem } from "@/workbench/contributions";
import { buildReport } from "./context";
import { DebugStatus } from "./DebugStatus";
import { DEBUG_PAGE_KIND, openDebugPage } from "./page";
import { restoreDebugMode, setDebugMode, useDebug } from "./recorder";

export { debugEvent, debugSpan } from "./recorder";

export function activate(): () => void {
  const disposers = [
    restoreDebugMode(),
    registerEditorKind({
      kind: DEBUG_PAGE_KIND,
      component: lazyComponent(() => import("./DebugPage").then((m) => m.DebugPage)),
      title: () => "Debug",
      icon: () => "toolwindow-debug",
    }),
    registerStatusItem({
      id: "promenade.debug",
      align: "right",
      priority: 4,
      title: "Debug Mode",
      component: DebugStatus,
    }),
    registerActions([
      {
        id: "promenade.debug.toggle",
        title: "Debug Mode",
        description:
          "Records what slows the IDE down (slow backend calls, freezes, memory, errors) to send in a report.",
        category: "Help",
        icon: "toolwindow-debug",
        keywords: ["debug", "diagnostics", "performance", "memory", "freeze", "slow", "report"],
        run: () => {
          const on = !useDebug.getState().on;
          setDebugMode(on);
          if (on) void openDebugPage();
        },
      },
      {
        id: "promenade.debug.open",
        title: "Show Debug Page",
        description: "What debug mode recorded so far, and its report.",
        category: "Help",
        icon: "toolwindow-debug",
        keywords: ["debug", "diagnostics", "report"],
        run: () => void openDebugPage(),
      },
      {
        id: "promenade.debug.copyReport",
        title: "Copy Debug Report",
        description: "Copies what debug mode recorded, as Markdown, to paste in a message.",
        category: "Help",
        icon: "copy",
        keywords: ["debug", "diagnostics", "report"],
        run: async () => writeClipboardText(await buildReport()),
      },
    ]),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
