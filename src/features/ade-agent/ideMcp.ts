/**
 * The IDE's MCP server, through which agent sessions reach PromenADE's tools (the review plan,
 * notes in the code, the task list). Sessions only get those tools while it is on, and it is
 * off by default: the features that need it offer to turn it on, and say when it is off.
 */
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { loadSettings, useProject } from "@/platform/project";
import { confirm } from "@/workbench/messages";
import { notify } from "@/workbench/notificationStore";

/** Whether the IDE's MCP server is on. */
export const useIdeMcp = () => useProject((s) => s.settings?.mcpServer?.enabled ?? false);

export const ideMcpEnabled = () => useProject.getState().settings?.mcpServer?.enabled ?? false;

/**
 * Turns the IDE's MCP server on; its sessions are given the IDE's tools (idle ones restart
 * with them). False, and says why, when it could not be.
 */
export async function enableIdeMcp(): Promise<boolean> {
  try {
    await call(commands.settingsSet("global", "mcpServer.enabled", "true"));
    await loadSettings();
    return true;
  } catch (e) {
    notify({
      level: "error",
      title: tx("The IDE's MCP server could not be turned on"),
      body: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
}

/** Whether sessions can use the IDE's tools, after offering to turn its MCP server on. */
export async function ensureIdeMcp(): Promise<boolean> {
  if (ideMcpEnabled()) return true;
  const turnOn = await confirm({
    title: tx("Let Agents Use the IDE?"),
    message: tx(
      "The IDE's MCP server is off, so the agent cannot show its review here (the plan of the files, the notes in the code). Turn it on? It only listens on this computer.",
    ),
    ok: tx("Turn On"),
  });
  return turnOn && enableIdeMcp();
}
