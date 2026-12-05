/**
 * Claude desktop's look for the agent sessions: a style sheet over upstream's session view
 * (claudeLook.css), and Claude's menus for the popups opened from it (claudePopups.css).
 */
import viewCss from "./claudeLook.css?raw";
import popupCss from "./claudePopups.css?raw";

const SESSION = 'div[class*="_session_"]';
const POPUP = '[role="presentation"], [role="dialog"], [role="menu"], [role="listbox"]';
/** How long after a click or a key in a session a new popup counts as opened from it. */
const OPENED_WITHIN_MS = 1500;

/** Marks `data-claude-popup` the popups opened from a session: they mount on the body. */
export function followPopups(root: HTMLElement = document.body): () => void {
  let fromSession = false;
  let at = 0;
  const note = (e: Event) => {
    fromSession = e.target instanceof Element && !!e.target.closest(SESSION);
    at = performance.now();
  };
  document.addEventListener("pointerdown", note, true);
  document.addEventListener("keydown", note, true);
  const observer = new MutationObserver((records) => {
    if (!fromSession || performance.now() - at > OPENED_WITHIN_MS) return;
    for (const record of records)
      for (const node of record.addedNodes)
        if (node instanceof HTMLElement && (node.matches(POPUP) || node.querySelector(POPUP)))
          node.dataset.claudePopup = "";
  });
  observer.observe(root, { childList: true });
  return () => {
    observer.disconnect();
    document.removeEventListener("pointerdown", note, true);
    document.removeEventListener("keydown", note, true);
  };
}

export function activate(): () => void {
  const style = document.createElement("style");
  style.dataset.adeClaudeLook = "";
  style.textContent = `${viewCss}\n${popupCss}`;
  document.head.append(style);
  const offPopups = followPopups();
  return () => {
    offPopups();
    style.remove();
  };
}
