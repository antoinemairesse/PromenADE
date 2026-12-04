/**
 * Test mode (feature 5): in test files, each test's body shows as one line saying what the
 * test checks, from its docstring, display name, title or name. Turned on and off from the
 * status bar or the action Test Mode.
 */
import "./tests.css";
import { registerEditorContribution } from "@/editor/api";
import { registerActions } from "@/platform/actions";
import { registerStatusItem } from "@/workbench/contributions";
import { setTestMode, testModeExtension, useTestMode } from "./editor";
import { TestModeStatus } from "./TestModeStatus";

export function activate(): () => void {
  const disposers = [
    registerEditorContribution({ id: "promenade.testMode", order: 133, extensions: testModeExtension }),
    registerStatusItem({
      id: "promenade.testMode",
      align: "right",
      priority: 4,
      title: "Test Mode",
      component: TestModeStatus,
    }),
    registerActions([
      {
        id: "promenade.testMode.toggle",
        title: "Test Mode",
        description:
          "Shows each test of a test file as the one line saying what it checks; click a line to see the test's code.",
        category: "View",
        when: "projectOpen",
        keywords: ["test", "tests", "summary", "fold", "pytest", "junit"],
        toggled: () => useTestMode.getState().on,
        run: () => setTestMode(!useTestMode.getState().on),
      },
    ]),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
