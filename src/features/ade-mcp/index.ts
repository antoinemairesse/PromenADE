/**
 * The agent drives the IDE over MCP (feature 9): PromenADE's MCP tools (crates/ide-host/src/
 * mcp/promenade.rs) reach the window as `promenade.mcp.<tool>` actions
 * (src/features/mcp/requests.ts), which run them here: a review plan, notes between the lines,
 * a task list in the Tasks tool window.
 */
import { registerActions } from "@/platform/actions";
import { registerToolWindow } from "@/workbench/contributions";
import { TasksView } from "./TasksView";
import { TASKS_TOOL_WINDOW, TOOLS, runTool } from "./tools";

interface ToolRequest {
  args: unknown;
  answer: (value: string) => void;
}

const isToolRequest = (arg: unknown): arg is ToolRequest =>
  !!arg && typeof arg === "object" && "answer" in arg && typeof (arg as ToolRequest).answer === "function";

export function activate(): () => void {
  const disposers = [
    registerToolWindow({
      id: TASKS_TOOL_WINDOW,
      title: "Tasks",
      icon: "list",
      anchor: "right",
      order: 5,
      component: TasksView,
    }),
    registerActions(
      Object.keys(TOOLS).map((tool) => ({
        id: `promenade.mcp.${tool}`,
        title: tool,
        category: "Agents",
        // Run by an agent's MCP call, which passes its arguments.
        hidden: true,
        enabled: ({ arg }) => isToolRequest(arg),
        run: async ({ arg }) => {
          if (isToolRequest(arg)) arg.answer(await runTool(tool, arg.args));
        },
      })),
    ),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
