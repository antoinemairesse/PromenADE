import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openTask: vi.fn(), executeAction: vi.fn() }));
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: mocks.executeAction,
}));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  maybeEditorService: () => ({
    activeInput: () => ({ kind: "agent-session", data: { task: "b" } }),
    onActiveInputChange: () => () => {},
  }),
}));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { EMPTY_ORGANIZE } from "@/features/agents/organize";
import { claudeModelOf, contextOf, dollars, modelName, priceOf, sessionCost, shortTokens } from "./cost";
import { costTotal, foldCost, loadCostRecords, trackCosts, useCostLedger } from "./costLedger";
import { ago, foldersOf, listSessions, placeOf, stateOf } from "./model";
import { SessionsView } from "./SessionsView";

const MIN = 60_000;
const task = (id: string, over: Partial<AgentTask> = {}) =>
  ({
    id,
    title: id,
    status: "ready",
    cwd: "/home/me/shop",
    isolation: "local",
    branch: null,
    updatedMs: 0,
    ...over,
  }) as AgentTask;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map(), entries: new Map(), unread: new Set(), organize: EMPTY_ORGANIZE });
  localStorage.clear();
  useCostLedger.setState({ records: {} });
});

const usd = (amount: number) => ({ used: 1, size: 2, cost: { amount, currency: "USD" } });

describe("sessions", () => {
  it("list the open sessions, most recent first, filtered by title or branch", () => {
    const tasks = [
      task("old", { updatedMs: 1 }),
      task("new", { updatedMs: 5 }),
      task("gone", { status: "archived", updatedMs: 9 }),
      task("fix", { updatedMs: 3, branch: "agent/login" }),
    ];
    expect(listSessions(tasks).map((t) => t.id)).toEqual(["new", "fix", "old"]);
    expect(listSessions(tasks, "LOGIN").map((t) => t.id)).toEqual(["fix"]);
  });

  it("say when and where they ran, and what they are doing", () => {
    expect([0, 5, 180, 2 * 1440, 15 * 1440].map((m) => ago(0, m * MIN))).toEqual([
      "now",
      "5m ago",
      "3h ago",
      "2d ago",
      "2w ago",
    ]);
    expect(placeOf(task("a"))).toBe("shop");
    expect(placeOf(task("a", { isolation: "worktree", branch: "agent/login" }))).toBe("login");
    expect(stateOf(task("a", { status: "running" }), false)).toBe("working");
    expect(stateOf(task("a", { status: "needsInput" }), false)).toBe("waiting");
    expect(stateOf(task("a"), true)).toBe("unread");
    expect(stateOf(task("a"), false)).toBeNull();
  });

  it("open the one clicked, the one open in the editor marked", () => {
    useAgents.setState({
      tasks: new Map([
        ["a", task("a", { title: "Fix login" })],
        ["b", task("b", { title: "Add cart" })],
      ]),
    });
    render(<SessionsView />);
    expect(screen.getByText("Add cart").closest("button")?.getAttribute("aria-current")).toBe("true");
    screen.getByText("Fix login").click();
    expect(mocks.openTask).toHaveBeenCalledWith("a");
  });

  it("sort the sessions into their folders, the others below; a search hides the folders without a match", () => {
    const organize = {
      groups: [
        { id: "f1", name: "Shop" },
        { id: "f2", name: "Docs" },
      ],
      groupOf: { a: "f1", c: "f1", d: "gone" },
    };
    const all = ["a", "b", "c", "d"].map((id) => task(id));
    const { folders, loose } = foldersOf(all, organize);
    expect(folders.map((f) => [f.name, f.sessions.map((t) => t.id)])).toEqual([
      ["Shop", ["a", "c"]],
      ["Docs", []],
    ]);
    expect(loose.map((t) => t.id)).toEqual(["b", "d"]);
    expect(foldersOf([task("a")], organize, "a").folders.map((f) => f.name)).toEqual(["Shop"]);
  });

  it("show the folders, fold them, and move a session dropped on one", () => {
    useAgents.setState({
      tasks: new Map([
        ["a", task("a", { title: "Fix login" })],
        ["b", task("b", { title: "Add cart" })],
      ]),
      organize: { groups: [{ id: "f1", name: "Shop" }], groupOf: { a: "f1" }, pinned: [] },
    });
    render(<SessionsView />);
    const folder = screen.getByRole("button", { name: /^Shop/ });
    expect(screen.getByRole("list", { name: "Shop" }).textContent).toContain("Fix login");
    fireEvent.click(folder);
    expect(screen.queryByRole("list", { name: "Shop" })).toBeNull();
    expect(folder.getAttribute("aria-expanded")).toBe("false");

    const data = new Map<string, string>();
    const dataTransfer = {
      types: [] as string[],
      setData: (k: string, v: string) => {
        data.set(k, v);
        dataTransfer.types.push(k);
      },
      getData: (k: string) => data.get(k) ?? "",
    };
    fireEvent.dragStart(screen.getByText("Add cart"), { dataTransfer });
    fireEvent.dragOver(folder, { dataTransfer });
    fireEvent.drop(folder, { dataTransfer });
    expect(useAgents.getState().organize.groupOf.b).toBe("f1");
  });

  it("name the model a session runs on, from its id or its setting", () => {
    expect(claudeModelOf("claude-opus-4-5-20251101")).toEqual({ family: "opus", version: 4.5 });
    expect(claudeModelOf("Sonnet 5.5 · Best for everyday tasks")).toEqual({ family: "sonnet", version: 5.5 });
    expect(claudeModelOf("opus[1m]")).toEqual({ family: "opus", version: null });
    expect(claudeModelOf("gpt-5.4")).toBeNull();
    const setting = (current: string) =>
      ({
        config: [
          {
            id: "model",
            category: "model",
            current,
            values: [
              { value: "default", name: "Default (recommended)", description: "Opus 5.5 · Most capable" },
              { value: "custom", name: "My model (recommended)", description: null },
            ],
          },
        ],
        model: null,
      }) as unknown as AgentTask;
    expect(modelName(setting("default"))).toBe("Opus 5.5");
    expect(modelName(setting("custom"))).toBe("My model");
    expect(modelName({ config: [], model: "gpt-5.4" } as unknown as AgentTask)).toBe("gpt-5.4");
  });

  it("price a session: what the agent reports, else its turns' tokens at the model's API prices", () => {
    expect(priceOf({ family: "opus", version: 4.1 }).input).toBe(15);
    expect(priceOf({ family: "opus", version: 4.6 }).input).toBe(5);
    expect(priceOf({ family: "opus", version: null }).input).toBe(4);
    const sonnet = { provider: "claude", model: "claude-sonnet-4-6", config: [] } as unknown as AgentTask;
    expect(sessionCost({ ...sonnet, usage: { used: 1, size: 2, cost: { amount: 1.5, currency: "USD" } } }, [])).toEqual(
      {
        amount: 1.5,
        estimated: false,
      },
    );
    const turn = {
      type: "user",
      text: "",
      attachments: [],
      turnTokens: { input: 1000, cached: 100_000, output: 2000 },
    };
    // 1k in at $3, 100k cached at $0.30, 2k out at $15, per million.
    expect(sessionCost(sonnet, [turn, turn] as never)).toEqual({ amount: 2 * 0.063, estimated: true });
    expect(sessionCost(sonnet, [])).toBeNull();
    expect(sessionCost({ ...sonnet, model: "gpt-5.4" }, [turn] as never)).toBeNull();
    expect([0.004, 0.42, 12.3, 250].map(dollars)).toEqual(["<$0.01", "$0.42", "$12.30", "$250"]);
  });

  it("colour the context by how full it is", () => {
    const at = (used: number) => contextOf({ usage: { used, size: 200_000 } } as AgentTask)?.tone;
    expect([40_000, 100_000, 159_000, 160_000].map(at)).toEqual(["ok", "warning", "warning", "danger"]);
    expect(contextOf({ usage: null } as AgentTask)).toBeNull();
    expect([850, 84_200, 1_200_000].map(shortTokens)).toEqual(["850", "84k", "1.2M"]);
  });

  it("show each session's model, cost and context on its card", () => {
    useAgents.setState({
      tasks: new Map([
        [
          "a",
          task("a", {
            title: "Fix login",
            provider: "claude",
            model: "claude-opus-4-6",
            config: [],
            usage: { used: 84_000, size: 200_000, cost: { amount: 0.42, currency: "USD" } },
          }),
        ],
      ]),
    });
    render(<SessionsView />);
    const card = screen.getByText("Fix login").closest("button")!;
    expect(card.textContent).toContain("Opus 4.6");
    expect(card.textContent).toContain("$0.42");
    expect(card.textContent).toContain("84k / 200k");
    expect(card.querySelector("[data-tone]")?.getAttribute("data-tone")).toBe("ok");
  });

  it("never lower a session's cost when its agent counts from zero again (compaction, reload, undo)", () => {
    let r = foldCost(undefined, 2, "/p");
    r = foldCost(r, 8, "/p");
    expect(costTotal(r, 8)).toBe(8);
    // A new process reports what it spent itself: the previous 8 are carried.
    r = foldCost(r, 1, "/p");
    expect(r).toMatchObject({ carried: 8, last: 1 });
    expect(costTotal(r, 1)).toBe(9);
    r = foldCost(r, 3, "/p");
    expect(costTotal(r, 3)).toBe(11);
    // No report (after an undo the agent starts over): what was spent stays.
    expect(costTotal(r, null)).toBe(11);
    // A stale copy of an earlier report of the same process (the task file saved before it) is no restart.
    r = foldCost(r, 1, "/p");
    expect(costTotal(r, 1)).toBe(11);
    expect(costTotal(undefined, 0.5)).toBe(0.5);
    expect(costTotal(undefined, null)).toBeNull();
  });

  it("follow the costs while the app runs, saved for the next start; a new session starts at its own", () => {
    useAgents.setState({ tasks: new Map([["a", task("a", { projectRoot: "/p", usage: usd(8) } as never)]]) });
    const untrack = trackCosts();
    useAgents.setState({ tasks: new Map([["a", task("a", { projectRoot: "/p", usage: usd(1) } as never)]]) });
    expect(useCostLedger.getState().records.a).toMatchObject({ carried: 8, last: 1 });
    // The app restarts: the task comes back with its last reported cost, then its agent starts over.
    expect(loadCostRecords().a).toMatchObject({ carried: 8, last: 1 });
    untrack();
    useCostLedger.setState({ records: loadCostRecords() });
    const again = trackCosts();
    useAgents.setState({
      tasks: new Map([
        ["a", task("a", { projectRoot: "/p", usage: usd(0.5) } as never)],
        ["b", task("b", { projectRoot: "/p", usage: usd(0.2) } as never)],
      ]),
    });
    const { records } = useCostLedger.getState();
    expect(costTotal(records.a, 0.5)).toBe(9.5);
    expect(costTotal(records.b, 0.2)).toBe(0.2);
    // A session that no longer exists is forgotten; another project's are kept.
    useCostLedger.setState({
      records: { ...useCostLedger.getState().records, z: { root: "/other", carried: 1, last: 1, run: [] } },
    });
    useAgents.setState({ tasks: new Map([["b", task("b", { projectRoot: "/p", usage: usd(0.3) } as never)]]) });
    expect(Object.keys(loadCostRecords()).sort()).toEqual(["b", "z"]);
    again();
  });

  it("show the cost carried over the agent's restarts on the card", () => {
    useCostLedger.setState({ records: { a: { root: null, carried: 8, last: 1, run: [] } } });
    useAgents.setState({
      tasks: new Map([["a", task("a", { title: "Fix login", provider: "claude", config: [], usage: usd(1.25) })]]),
    });
    render(<SessionsView />);
    expect(screen.getByText("Fix login").closest("button")!.textContent).toContain("$9.25");
  });

  it("open the import of past Claude Code conversations", () => {
    render(<SessionsView />);
    fireEvent.click(screen.getByRole("button", { name: "Import Sessions…" }));
    expect(mocks.executeAction).toHaveBeenCalledWith("agents.importSessions");
    expect(screen.getByText(/Import Sessions…$/, { selector: "p" })).toBeTruthy();
  });
});
