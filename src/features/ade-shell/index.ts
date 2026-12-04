/**
 * PromenADE's shell: what makes this fork look and feel like PromenADE on top of the upstream
 * workbench. The feature profile (`profile.ts`) is applied by `features/index.ts`; this feature
 * adds the dock styling and the integrations' coloured dock icons.
 */
import "./dock.css";
import { installDockIcons } from "./dockIcons";

export { keepFeature } from "./profile";

export function activate(): () => void {
  return installDockIcons();
}
