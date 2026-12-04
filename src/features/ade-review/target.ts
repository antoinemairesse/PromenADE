/** Choosing the branch a review compares with: the branch this one will be merged into. */
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { chooseItem } from "@/workbench/inputDialogs";
import { setTarget, useReview } from "./store";

/** Branch names offered as targets: remote branches first, then local ones, without HEAD's own. */
export function targetChoices(branches: readonly { name: string; remote: boolean; current: boolean }[]): string[] {
  const names = (remote: boolean) =>
    branches
      .filter((b) => b.remote === remote && !b.current && !b.name.endsWith("/HEAD"))
      .map((b) => b.name)
      .sort((a, b) => a.localeCompare(b));
  return [...names(true), ...names(false)];
}

export async function chooseTarget(): Promise<void> {
  const branches = await call(commands.vcsBranches(null)).catch(() => []);
  const current = useReview.getState().target;
  const items = targetChoices(branches);
  const picked = await chooseItem({
    title: current ? tx`Target Branch (now ${current})` : tx("Target Branch"),
    items,
    empty: tx("No other branch in this repository"),
  });
  if (picked) await setTarget(picked);
}
