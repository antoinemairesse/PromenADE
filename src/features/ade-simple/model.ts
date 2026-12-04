/**
 * Simple view: only what is used every day stays on screen — the files, Git and the review on
 * the one tool window bar, the Agents window with them, Claude's usage in the status bar, the
 * project and branch in the title bar. Everything else is hidden, not removed: shortcuts, menus
 * and Find Action still reach it, and leaving the view brings it all back.
 */
import { create } from "zustand";

const STORAGE_KEY = "promenade.simpleView";
const AGENTS_SLOT_KEY = "promenade.simpleView.agentsSlot";

/** Tool windows kept on the bar. */
export const KEPT_TOOL_WINDOWS = ["project", "commit", "git", "review", "agents"] as const;
/** Title bar widgets kept (beside the project widget, which is not a contributed item). */
export const KEPT_TITLE_ITEMS = ["vcs.branch", "agents.newTask", "promenade.simpleView"] as const;
/** Status bar widgets kept. */
export const KEPT_STATUS_ITEMS = ["promenade.usage"] as const;
/** The tool window moved to the left bar, so there is only one. */
export const AGENTS_WINDOW = "agents";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the view holds for this session.
  }
}

export const useSimpleView = create<{ on: boolean }>(() => ({ on: read(STORAGE_KEY) === "1" }));

export function setSimpleView(on: boolean): void {
  write(STORAGE_KEY, on ? "1" : null);
  useSimpleView.setState({ on });
}

/** Where the Agents window was before the view moved it, to put it back. */
export const savedAgentsSlot = () => read(AGENTS_SLOT_KEY);
export const saveAgentsSlot = (slot: string | null) => write(AGENTS_SLOT_KEY, slot);

const not = (attr: string, ids: readonly string[]) => ids.map((id) => `:not([${attr}="${id}"])`).join("");

/** The style sheet that hides the rest while the view is on (`html[data-ade-simple]`). */
export function simpleViewCss(): string {
  const on = "html[data-ade-simple]";
  return [
    // Tool window bars: the kept buttons on the left one; no right bar, no "More" button.
    `${on} [data-stripe-button]${not("data-stripe-button", KEPT_TOOL_WINDOWS)} { display: none !important; }`,
    `${on} [data-stripe-slot] > div:has(> [data-stripe-button]${not("data-stripe-button", KEPT_TOOL_WINDOWS)}) { display: none !important; }`,
    `${on} [data-stripe-side="right"], ${on} :has(+ [data-stripe-side="right"])[role="separator"] { display: none !important; }`,
    `${on} [data-stripe-side] [aria-haspopup]:not([data-stripe-button]) { display: none !important; }`,
    // Title bar: project, branch, new agent task and this view's switch.
    `${on} [data-title-item]${not("data-title-item", KEPT_TITLE_ITEMS)} { display: none !important; }`,
    // Status bar: Claude's usage.
    `${on} [data-status-item]${not("data-status-item", KEPT_STATUS_ITEMS)} { display: none !important; }`,
  ].join("\n");
}
