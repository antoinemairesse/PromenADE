import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerToolWindow } from "@/workbench/contributions";
import { showToolWindow, slotOfId, useToolWindowLayout } from "@/workbench/toolwindows/store";
import { activate } from "./index";
import { setSimpleView, simpleViewCss, useSimpleView } from "./model";

const window = (id: string, anchor: "left" | "right" | "bottom") =>
  registerToolWindow({ id, title: id, icon: "list", anchor, component: () => null });

let disposers: Array<() => void> = [];

beforeEach(() => {
  localStorage.clear();
  useSimpleView.setState({ on: false });
  useToolWindowLayout.setState({ scope: "test" });
  disposers = [window("project", "left"), window("agents", "right"), window("terminal", "bottom")];
});
afterEach(() => {
  disposers.reverse().forEach((d) => d());
  setSimpleView(false);
});

describe("simple view", () => {
  it("hides everything but the kept tool windows, title and status widgets", () => {
    const css = simpleViewCss();
    expect(css).toContain('[data-stripe-button]:not([data-stripe-button="project"])');
    expect(css).toContain(':not([data-stripe-button="agents"])');
    expect(css).toContain('[data-stripe-side="right"]');
    expect(css).toContain('[data-title-item]:not([data-title-item="vcs.branch"])');
    expect(css).toContain('[data-status-item]:not([data-status-item="promenade.usage"])');
    // Every rule only applies while the view is on.
    for (const rule of css.split("\n")) expect(rule.startsWith("html[data-ade-simple]")).toBe(true);
  });

  it("moves the Agents window to the one bar, closes the others, and puts everything back", () => {
    disposers.push(activate());
    showToolWindow("terminal");
    expect(useToolWindowLayout.getState().visible.bottom).toBe("terminal");

    setSimpleView(true);
    expect(document.documentElement.hasAttribute("data-ade-simple")).toBe(true);
    expect(slotOfId("agents")).toBe("left");
    expect(useToolWindowLayout.getState().visible.bottom).toBeNull();
    expect(localStorage.getItem("promenade.simpleView")).toBe("1");

    setSimpleView(false);
    expect(document.documentElement.hasAttribute("data-ade-simple")).toBe(false);
    expect(slotOfId("agents")).toBe("right");
  });
});
