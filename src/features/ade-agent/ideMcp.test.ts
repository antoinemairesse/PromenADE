import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ settingsSet: vi.fn(), confirm: vi.fn(), loadSettings: vi.fn() }));
vi.mock("@/workbench/messages", () => ({ confirm: mocks.confirm }));
vi.mock("@/platform/project", async (original) => ({
  ...(await original<typeof import("@/platform/project")>()),
  loadSettings: mocks.loadSettings,
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, settingsSet: mocks.settingsSet } };
});

import type { Settings } from "@/bindings";
import { useProject } from "@/platform/project";
import { ensureIdeMcp } from "./ideMcp";

const mcp = (enabled: boolean) => useProject.setState({ settings: { mcpServer: { enabled } } as unknown as Settings });

afterEach(() => {
  vi.clearAllMocks();
  useProject.setState({ settings: null });
});

describe("ensureIdeMcp", () => {
  it("does nothing while the IDE's MCP server is on", async () => {
    mcp(true);
    expect(await ensureIdeMcp()).toBe(true);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it("offers to turn it on, and turns it on when the user agrees", async () => {
    mcp(false);
    mocks.settingsSet.mockResolvedValue({ status: "ok", data: {} });
    mocks.confirm.mockResolvedValue(true);
    expect(await ensureIdeMcp()).toBe(true);
    expect(mocks.settingsSet).toHaveBeenCalledWith("global", "mcpServer.enabled", "true");
    expect(mocks.loadSettings).toHaveBeenCalled();

    mocks.settingsSet.mockClear();
    mocks.confirm.mockResolvedValue(false);
    expect(await ensureIdeMcp()).toBe(false);
    expect(mocks.settingsSet).not.toHaveBeenCalled();
  });
});
