import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerToolWindow } from "@/workbench/contributions";
import { showToolWindow, useToolWindowLayout } from "@/workbench/toolwindows/store";
import { activate } from "./index";
import { setSimpleView, simpleViewCss, useSimpleView } from "./model";
import { useLeftBar } from "./StripeTools";

const window = (id: string, anchor: "left" | "right" | "bottom") =>
  registerToolWindow({ id, title: id, icon: "list", anchor, component: () => null });

let disposers: Array<() => void> = [];

beforeEach(() => {
  localStorage.clear();
  useSimpleView.setState({ on: false });
  useToolWindowLayout.setState({ scope: "test" });
  disposers = [window("project", "left"), window("terminal", "bottom")];
});
afterEach(() => {
  disposers.reverse().forEach((d) => d());
  setSimpleView(false);
});

describe("simple view", () => {
  it("hides everything but the kept tool windows, title and status widgets", () => {
    const css = simpleViewCss({ search: "Search Everywhere", settings: "IDE and Project Settings" });
    expect(css).toContain('[data-stripe-button]:not([data-stripe-button="project"])');
    expect(css).toContain(':not([data-stripe-button="promenade.sessions"])');
    expect(css).toContain('[data-stripe-side="right"]');
    expect(css).toContain('[data-title-item]:not([data-title-item="vcs.branch"])');
    expect(css).toContain('button[aria-label="Search Everywhere"]');
    expect(css).toContain("footer:has([data-status-item])");
    expect(css).toContain("html:not([data-ade-simple]) [data-ade-stripe-tools] [data-ade-simple-only]");
    // Every rule depends on the view being on (or off, for what only the view shows).
    for (const rule of css.split("\n")) expect(rule).toMatch(/^html(\[data-ade-simple\]|:not\(\[data-ade-simple\]\))/);
  });

  it("closes the other tool windows, and brings everything back", () => {
    disposers.push(activate());
    showToolWindow("terminal");
    expect(useToolWindowLayout.getState().visible.bottom).toBe("terminal");

    setSimpleView(true);
    expect(document.documentElement.hasAttribute("data-ade-simple")).toBe(true);
    expect(useToolWindowLayout.getState().visible.bottom).toBeNull();
    expect(localStorage.getItem("promenade.simpleView")).toBe("1");

    setSimpleView(false);
    expect(document.documentElement.hasAttribute("data-ade-simple")).toBe(false);
  });
});

describe("the left bar", () => {
  const frame = () => {
    const outer = document.createElement("div");
    const bar = document.createElement("nav");
    bar.dataset.stripeSide = "left";
    outer.append(bar);
    return { outer, bar };
  };
  afterEach(() => document.body.replaceChildren());

  it("follows the bar as the workbench renders it again", async () => {
    const first = frame();
    document.body.append(first.outer);
    const { result, unmount } = renderHook(() => useLeftBar());
    expect(result.current).toBe(first.bar);

    // Changes elsewhere on the page leave it be.
    await act(async () => document.body.append(document.createElement("div")));
    expect(result.current).toBe(first.bar);

    // An ancestor of the bar leaves the page, then a new bar comes.
    await act(async () => first.outer.remove());
    expect(result.current).toBeNull();
    const second = frame();
    await act(async () => document.body.append(second.outer));
    expect(result.current).toBe(second.bar);
    unmount();
  });
});
