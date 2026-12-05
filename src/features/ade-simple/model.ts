/**
 * Simple view: only what is used every day stays on screen — the files, Git, the review and the
 * Sessions window on the one tool window bar, Claude's usage in the status bar, the
 * project and branch in the title bar. Everything else is hidden, not removed: shortcuts, menus
 * and Find Action still reach it, and leaving the view brings it all back.
 */
import { create } from "zustand";

const STORAGE_KEY = "promenade.simpleView";

/** Tool windows kept on the bar. */
export const KEPT_TOOL_WINDOWS = [
  "project",
  "commit",
  "git",
  "review",
  "promenade.sessions",
  "promenade.gitlab",
] as const;
/** Title bar widgets kept (beside the project widget, which is not a contributed item). */
export const KEPT_TITLE_ITEMS = ["vcs.branch"] as const;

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

const not = (attr: string, ids: readonly string[]) => ids.map((id) => `:not([${attr}="${id}"])`).join("");

/** Buttons of the title bar the view hides, by their (translated) names. */
export interface HiddenButtons {
  search: string;
  settings: string;
}

/** The style sheet that hides the rest while the view is on (`html[data-ade-simple]`). */
export function simpleViewCss(buttons: HiddenButtons): string {
  const on = "html[data-ade-simple]";
  const off = "html:not([data-ade-simple])";
  return [
    // One tool window bar, a bit wider, with larger icons.
    `${on} [data-stripe-side] { --stripe-icon-button: 44px; --stripe-outer-padding: 7px; --stripe-inner-padding: 7px; }`,
    `${on} [data-stripe-button] svg, ${on} [data-ade-stripe-tools] > button svg { width: 24px; height: 24px; }`,
    // The kept buttons only; the lower group (Git) joins the others; no right bar, no "More".
    `${on} [data-stripe-button]${not("data-stripe-button", KEPT_TOOL_WINDOWS)} { display: none !important; }`,
    `${on} [data-stripe-slot] > div:has(> [data-stripe-button]${not("data-stripe-button", KEPT_TOOL_WINDOWS)}) { display: none !important; }`,
    `${on} [data-stripe-side="right"], ${on} :has(+ [data-stripe-side="right"])[role="separator"] { display: none !important; }`,
    `${on} [data-stripe-side] [aria-haspopup]:not([data-stripe-button]) { display: none !important; }`,
    `${on} [data-stripe-spacer] { order: 1; }`,
    `${on} [data-ade-stripe-tools] { order: 2; }`,
    // Title bar: project and branch; the settings and Claude's usage move to the bar.
    `${on} [data-title-item]${not("data-title-item", KEPT_TITLE_ITEMS)} { display: none !important; }`,
    `${on} button[aria-label="${buttons.search}"], ${on} button[aria-label="${buttons.settings}"] { display: none !important; }`,
    `${off} [data-ade-stripe-tools] [data-ade-simple-only] { display: none !important; }`,
    // No status bar.
    `${on} footer:has([data-status-item]) { display: none !important; }`,
  ].join("\n");
}
