/**
 * The foot of the left tool window bar: the switch between the simple view and the full IDE
 * (always); in the simple view, Claude's usage (the status bar is gone) and the settings (the
 * title bar no longer has them).
 * Rendered into the bar, which the workbench owns, through a portal.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { UsageStatus } from "@/features/ade-usage/UsageStatus";
import { Icon } from "@/ui";
import { useSimpleView } from "./model";
import styles from "./StripeTools.module.css";

/** One window with a single side bar: the simple view. */
function SimpleIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 22 22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2.75" y="3.75" width="16.5" height="14.5" rx="2.5" />
      <path d="M7.75 3.75v14.5" />
      <path d="M11 8.5h5M11 11h5M11 13.5h3" strokeLinecap="round" />
    </svg>
  );
}

/** A window with side bars and a bottom panel: the full IDE. */
function FullIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 22 22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2.75" y="3.75" width="16.5" height="14.5" rx="2.5" />
      <path d="M7.25 3.75v10M14.75 3.75v10M2.75 13.75h16.5" />
    </svg>
  );
}

const leftBar = () => document.querySelector<HTMLElement>('[data-stripe-side="left"]');

/**
 * The left bar, followed as the workbench renders it again. Watching every change under the
 * body would run on each keystroke and scroll of a big IDE (and the webview records each one),
 * so while the bar is on the page only its line of ancestors is watched, for the bar or one of
 * them leaving it; the whole body only while there is no bar.
 */
export function useLeftBar(): HTMLElement | null {
  const [bar, setBar] = useState(leftBar);
  useEffect(() => {
    let current: HTMLElement | null = null;
    const observer = new MutationObserver(() => {
      if (!current?.isConnected) follow();
    });
    const follow = () => {
      current = leftBar();
      const now = current;
      setBar((b) => (b === now ? b : now));
      observer.disconnect();
      if (!now) observer.observe(document.body, { childList: true, subtree: true });
      else for (let n = now.parentNode; n; n = n.parentNode) observer.observe(n, { childList: true });
    };
    follow();
    return () => observer.disconnect();
  }, []);
  return bar;
}

export function StripeTools() {
  const bar = useLeftBar();
  const on = useSimpleView((s) => s.on);
  if (!bar) return null;
  return createPortal(
    <div className={styles.tools} data-ade-stripe-tools="">
      <div data-ade-simple-only="">
        <UsageStatus variant="ring" />
      </div>
      <button
        type="button"
        className={styles.tool}
        data-ade-simple-only=""
        aria-label={tx("Settings")}
        data-tooltip={tx("Settings")}
        data-tooltip-stripe="left"
        onClick={() => void executeAction("file.settings")}
      >
        <Icon name="settings" size={20} />
      </button>
      <button
        type="button"
        className={styles.tool}
        aria-pressed={on}
        aria-label={on ? tx("Show the Full IDE") : tx("Switch to the Simple View")}
        data-tooltip={on ? tx("Show the Full IDE") : tx("Switch to the Simple View")}
        data-tooltip-stripe="left"
        onClick={() => void executeAction("promenade.simpleView.toggle")}
      >
        {on ? <FullIcon /> : <SimpleIcon />}
      </button>
    </div>,
    bar,
  );
}
