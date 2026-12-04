/**
 * Claude usage (feature 7): a status bar widget with Claude's 5-hour and weekly limits, and the
 * open Claude sessions.
 */
import { registerStatusItem } from "@/workbench/contributions";
import { UsageStatus } from "./UsageStatus";

export function activate(): () => void {
  return registerStatusItem({
    id: "promenade.usage",
    align: "right",
    priority: 5,
    title: "Claude Usage",
    component: UsageStatus,
  });
}
