/** Status bar switch for test mode, shown while a test file is in the editor. */
import { useEditorRegistry } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { setTestMode, useTestMode } from "./editor";
import { isTestFile } from "./model";
import styles from "./TestModeStatus.module.css";

export function TestModeStatus() {
  const path = useEditorRegistry((s) => s.active?.ctx.path ?? null);
  const on = useTestMode((s) => s.on);
  const root = useProject((s) => s.project?.root);
  if (!path || !isTestFile(path, root)) return null;
  return (
    <button
      type="button"
      className={styles.item}
      aria-pressed={on}
      onClick={() => setTestMode(!on)}
      data-tooltip={tx("Show each test as the line saying what it checks")}
    >
      {on ? tx("Test mode: on") : tx("Test mode: off")}
    </button>
  );
}
