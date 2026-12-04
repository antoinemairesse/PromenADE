# PromenADE

A calm Agent Development Environment: write code, run your Claude Code sessions and review
their work in one place, one thing at a time.

PromenADE is a fork of [OpenIDEA](https://github.com/l0ng-ai/openidea), a native IDE with a
Rust core. It keeps OpenIDEA's engine (editor, code insight, Git, search, run and debug,
JetBrains keymaps and settings import) and changes the front: a lighter interface with only
the features an agent-driven workflow needs, and review tools built around coding agents.

> **Status: early development.** The shell (lighter workbench, dock, name) is in place; the
> review features below are being built.

## Why

Most IDEs and agent environments show everything at once. PromenADE shows what you need for
the task at hand and hides the rest. It is built for a daily workflow with Java (Quarkus),
Python (Django), a self-hosted GitLab and Claude Code.

## Features

| Feature                                                                                                                                        | Status    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| **IDE basics** from OpenIDEA: changed files, commits, branches, Ctrl+click, highlighting, errors and warnings, search                          | Available |
| **JetBrains compatibility**: IntelliJ keymap, import of a JetBrains `settings.zip` and recent projects                                         | Available |
| **Lighter workbench**: features outside the workflow are not activated; a dock with the integrations' official coloured icons                  | Available |
| **Simple review**: every changed file against the merge request's target branch, highlighted in the real code file, Ctrl+click still works     | Planned   |
| **Inline comments sent to the agent**: comment a line and the comment goes to the Claude Code session that wrote it (one session per worktree) | Planned   |
| **Viewed files**: a file marked viewed stays viewed until a new commit changes it, as in a GitLab merge request                                | Planned   |
| **AI review**: a review plan with files sorted by risk, trivial files folded, short explanations inserted between the lines of code            | Planned   |
| **Test mode**: each test body is shown as one line saying what the test checks                                                                 | Planned   |
| **Claude sessions**: sessions window and 5-hour / weekly usage always visible                                                                  | Planned   |
| **GitLab**: issues, merge requests and their comments                                                                                          | Planned   |
| **The agent drives the IDE over MCP**: task list and progress, annotations, opening files                                                      | Planned   |

## Build and run

Prerequisites: [Rust](https://rustup.rs) 1.96 or later, Node.js 22, pnpm 11, and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.

```sh
pnpm install
pnpm tauri dev      # build and launch the app (the first build takes several minutes)
pnpm test           # frontend tests
cargo test          # backend tests
```

OpenIDEA's [AGENTS.md](AGENTS.md) describes the architecture, commands and checks in detail.

## How the fork is organised

PromenADE's own code lives in separate modules so that rebasing on OpenIDEA stays simple:

- `src/features/ade-*`: PromenADE features. `ade-shell` holds the feature profile (which
  upstream features are hidden, `profile.ts`), the dock styling and the dock icons.
- Changes to OpenIDEA files are kept to a few lines. Today: `src/features/index.ts` (registers
  `ade-shell` and applies the profile), the app name and update endpoint in
  `src-tauri/tauri.conf.json`, the splash screen (`index.html`, `public/splash.css`), the title
  bar's default label and the two tests that follow them.
- Every PromenADE feature has tests, so a rebase can be checked by running them.

### Updating from OpenIDEA

```sh
git remote add upstream https://github.com/l0ng-ai/openidea.git   # once
git fetch upstream
git rebase upstream/main
pnpm vitest run src/features/ade-shell src/ui/icons.test.tsx src/workbench/TitleBar.test.tsx
```

## License

[Apache 2.0](LICENSE), like OpenIDEA. PromenADE is based on OpenIDEA by its contributors (see
[NOTICE](NOTICE)); bundled third-party assets are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

<sub>Not affiliated with OpenIDEA or JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
