/**
 * Claude desktop's look for the agent sessions (claudeLook.css): a style sheet over upstream's
 * session view, added while the feature is on.
 */
import css from "./claudeLook.css?raw";

export function activate(): () => void {
  const style = document.createElement("style");
  style.dataset.adeClaudeLook = "";
  style.textContent = css;
  document.head.append(style);
  return () => style.remove();
}
