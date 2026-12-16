/**
 * PromenADE's shell: what makes this fork look and feel like PromenADE on top of the upstream
 * workbench. The feature profile (`profile.ts`) is applied by `features/index.ts`; this feature
 * adds the dock styling, the integrations' coloured dock icons, and activates PromenADE's own
 * features, so upstream's feature list needs no entry for each of them.
 */
import "./dock.css";
import { activate as comment } from "@/features/ade-comment";
import { activate as debug } from "@/features/ade-debug";
import { activate as gitlab } from "@/features/ade-gitlab";
import { activate as mcp } from "@/features/ade-mcp";
import { activate as review } from "@/features/ade-review";
import { activate as claudeLook } from "@/features/ade-claude-look";
import { activate as sessions } from "@/features/ade-sessions";
import { activate as simple } from "@/features/ade-simple";
import { activate as tests } from "@/features/ade-tests";
import { activate as usage } from "@/features/ade-usage";
import { installDockIcons } from "./dockIcons";

export { keepFeature } from "./profile";

/** PromenADE's own features, in activation order. */
const FEATURES: Array<[string, () => void | (() => void)]> = [
  // First, so it records the others from the start.
  ["ade-debug", debug],
  ["ade-review", review],
  ["ade-comment", comment],
  ["ade-mcp", mcp],
  ["ade-tests", tests],
  ["ade-usage", usage],
  ["ade-sessions", sessions],
  ["ade-gitlab", gitlab],
  ["ade-claude-look", claudeLook],
  ["ade-simple", simple],
];

export function activate(): () => void {
  const disposers = [installDockIcons()];
  for (const [name, activateFeature] of FEATURES) {
    try {
      const dispose = activateFeature();
      if (dispose) disposers.push(dispose);
    } catch (e) {
      console.error(`feature ${name} failed to activate`, e);
    }
  }
  return () => disposers.reverse().forEach((d) => d());
}
