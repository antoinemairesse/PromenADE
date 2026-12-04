import { afterEach, describe, expect, it } from "vitest";
import { hasIcon } from "@/ui";
import { registerToolWindow, useContributions } from "@/workbench/contributions";
import { DOCK_ICONS, installDockIcons } from "./dockIcons";

const View = () => null;
const icon = (id: string) => useContributions.getState().toolWindows.get(id)?.icon;
const disposers: Array<() => void> = [];

afterEach(() => {
  disposers
    .splice(0)
    .reverse()
    .forEach((d) => d());
  useContributions.setState({ toolWindows: new Map() });
});

describe("dock icons", () => {
  it("uses registered icons only", () => {
    for (const name of Object.values(DOCK_ICONS)) expect(hasIcon(name), name).toBe(true);
  });

  it("gives a tool window registered before or after installation its dock icon", () => {
    disposers.push(
      registerToolWindow({ id: "agents", title: "Agents", icon: "list", anchor: "right", component: View }),
    );
    disposers.push(installDockIcons({ agents: "agent-claude", later: "agent-claude" }));
    expect(icon("agents")).toBe("agent-claude");

    disposers.push(registerToolWindow({ id: "later", title: "Later", icon: "list", anchor: "left", component: View }));
    expect(icon("later")).toBe("agent-claude");
  });

  it("re-applies the icon when the owning feature registers its tool window again", () => {
    disposers.push(installDockIcons({ agents: "agent-claude" }));
    disposers.push(
      registerToolWindow({ id: "agents", title: "Agents", icon: "list", anchor: "right", component: View }),
    );
    disposers.push(
      registerToolWindow({ id: "agents", title: "Agents 2", icon: "list", anchor: "right", component: View }),
    );
    expect(icon("agents")).toBe("agent-claude");
    expect(useContributions.getState().toolWindows.get("agents")?.title).toBe("Agents 2");
  });

  it("leaves the icon alone when the dock icon is unknown", () => {
    disposers.push(installDockIcons({ agents: "no-such-icon" }));
    disposers.push(
      registerToolWindow({ id: "agents", title: "Agents", icon: "list", anchor: "right", component: View }),
    );
    expect(icon("agents")).toBe("list");
  });
});
