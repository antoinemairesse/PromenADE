// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { promenadeIndexHtml } from "./indexHtml";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, path), "utf8");
const index = read("../../../index.html");
const fragment = read("splash.html");
const css = read("splash.css").replace(/\/\*[\s\S]*?\*\//g, "");

describe("PromenADE's splash in index.html", () => {
  it("replaces upstream's logo and wordmark and links its stylesheet", () => {
    const html = promenadeIndexHtml(index, fragment, false);
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain('<link rel="stylesheet" href="./splash.css" />');
    expect(head.indexOf("./splash.css")).toBeLessThan(head.indexOf("/src/features/ade-splash/splash.css"));
    const splash = html.slice(html.indexOf('<div id="splash"'));
    expect(splash).toContain('<div class="ade-splash-logo"');
    expect(splash).toContain("Promen<span>A</span>");
    expect(splash).toContain('<div class="splash-bar"');
    expect(html).not.toContain("openidea-logo");
    expect(html).not.toContain("splash-wordmark");
    expect(html).not.toContain("promenade:splash");
  });

  it("keeps upstream's splash in a vanilla build", () => {
    const html = promenadeIndexHtml(index, fragment, true);
    expect(html).toContain('<img class="splash-logo" src="/src/assets/openidea-logo.svg" alt="" />');
    expect(html).toContain('aria-label="OpenIDEA"');
    expect(html).not.toContain("ade-splash");
    expect(html).toBe(index.replace(/[ \t]*<!-- \/?promenade:splash\b[^>]*-->\r?\n/g, ""));
  });

  it("fails the build when index.html lost its markers", () => {
    expect(() => promenadeIndexHtml("<html><head></head><body></body></html>", fragment, false)).toThrow(/markers/);
  });

  it("uses nothing the release CSP blocks", () => {
    // Tauri hashes inline <style> blocks, which voids 'unsafe-inline': no style attributes either.
    expect(fragment.replace(/<!--[\s\S]*?-->/g, "")).not.toMatch(/\sstyle=|<style|<script|\son\w+=/i);
  });

  it("styles every class it uses and times every line", () => {
    const defined = new Set([...css.matchAll(/\.([\w-]+)/g)].map((m) => m[1]));
    const used = new Set([...fragment.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)));
    expect([...used].filter((c) => !defined.has(c))).toEqual([]);
    const lines = [...fragment.matchAll(/ade-splash-l(\d+)\b/g)].map((m) => m[1]);
    expect(lines.length).toBe(16);
    for (const n of lines) {
      const rule = new RegExp(String.raw`\.ade-splash-l${n}\s*\{[^}]*--x0:[^}]*--delay:`).exec(css);
      expect(rule, `.ade-splash-l${n}`).not.toBeNull();
    }
  });

  it("animates only what the compositor runs while the bundle loads", () => {
    const keyframes = [...css.matchAll(/@keyframes ([\w-]+)\s*\{((?:[^{}]*\{[^}]*\})*)\s*\}/g)];
    expect(keyframes.length).toBeGreaterThan(0);
    for (const [, name, body] of keyframes) {
      const props = [...body!.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      expect(
        props.filter((p) => p !== "transform" && p !== "opacity"),
        name,
      ).toEqual([]);
    }
  });
});
