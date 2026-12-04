/**
 * PromenADE's feature profile: the upstream features this fork does not activate, so the
 * workbench shows only what a Java (Quarkus) / Python (Django) + GitLab + Claude Code workflow
 * needs. Their code stays in the tree, so rebasing on upstream never conflicts here: only their
 * `activate()` is skipped. Only leaf features belong in this list (no other feature imports
 * them); `profile.test.ts` checks it.
 */
export const HIDDEN_FEATURES: ReadonlySet<string> = new Set([
  // Other stacks
  "dotnet",
  "aspnet",
  "rails",
  "logcat",
  "jni",
  "graphql",
  "thymeleaf",
  "cucumber",
  "jinja",
  // Tool windows and tools outside the workflow
  "notebook",
  "plots",
  "python-console",
  "profiler",
  "coverage",
  "macros",
  "scratch",
  "http-client",
  "deployment",
  "ssh",
  // GitHub (PromenADE targets GitLab) and upstream release notes
  "github",
  "whats-new",
]);

/** Whether the workbench activates the upstream feature `name`. */
export function keepFeature(name: string): boolean {
  return !HIDDEN_FEATURES.has(name);
}
