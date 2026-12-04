// @vitest-environment node
/**
 * Guards the feature profile across upstream rebases: a hidden feature must still exist under
 * that name, must stay a leaf (no other feature imports it, so skipping its `activate()` breaks
 * nothing), and the features PromenADE is built on are never hidden.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HIDDEN_FEATURES, keepFeature } from "./profile";

const SRC = resolve(import.meta.dirname, "../..");
const FEATURES = join(SRC, "features");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

function registeredFeatures(): Set<string> {
  const index = readFileSync(join(FEATURES, "index.ts"), "utf8");
  return new Set([...index.matchAll(/\[\s*"([\w-]+)",\s*\w+\s*\]/g)].map((m) => m[1]!));
}

describe("feature profile", () => {
  it("hides only features the workbench registers", () => {
    const registered = registeredFeatures();
    expect([...HIDDEN_FEATURES].filter((name) => !registered.has(name))).toEqual([]);
  });

  it("hides only leaf features: none is imported from outside its own folder", () => {
    const offenders: string[] = [];
    for (const path of sources(SRC)) {
      const rel = path.slice(SRC.length + 1).replace(/\\/g, "/");
      if (rel === "features/index.ts") continue;
      const text = readFileSync(path, "utf8");
      for (const name of HIDDEN_FEATURES) {
        if (rel.startsWith(`features/${name}/`)) continue;
        if (new RegExp(`["']@/features/${name}(?:/[^"']*)?["']`).test(text)) offenders.push(`${rel} → ${name}`);
      }
    }
    expect(offenders).toEqual([]);
    // Reads every source file: slow when the whole suite runs in parallel.
  }, 30_000);

  it("keeps the features PromenADE is built on", () => {
    for (const name of ["editor", "editor-lsp", "mcp", "app", "settings", "vcs", "run", "agents", "ade-shell"]) {
      expect(keepFeature(name), name).toBe(true);
    }
  });
});
