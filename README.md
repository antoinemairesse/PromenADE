<p align="center">
  <img src="src-tauri/icons/source/promenade.png" alt="PromenADE logo" width="128">
</p>

<h1 align="center">PromenADE</h1>

<p align="center">
  <b>A calm Agent Development Environment.</b><br>
  Write code, run your Claude Code sessions and review their work in one place, one thing at a time.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-1e2a44" alt="License: Apache 2.0"></a>
  <img src="https://img.shields.io/badge/status-early%20development-8fd3b0" alt="Status: early development">
  <img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri-e88f89" alt="Built with Rust and Tauri">
</p>

PromenADE is a fork of [OpenIDEA](https://github.com/l0ng-ai/openidea), a native IDE with a
Rust core. It keeps OpenIDEA's engine (editor, code insight, Git, search, run and debug,
JetBrains keymaps and settings import) and changes the front: a lighter interface with only
the features an agent-driven workflow needs, and review tools built around coding agents.

> **Status: early development.** Every feature below works and has tests; expect rough edges.
> Demo videos will come later.

<p align="center">
  <img src=".github/readme/sessions.png" alt="The simple view: the Sessions window and a Claude Code session in Claude desktop's style" width="900">
</p>

## Why

Most IDEs and agent environments show everything at once. PromenADE shows what you need for
the task at hand and hides the rest. It is built for a daily workflow with Java (Quarkus),
Python (Django), a self-hosted GitLab and Claude Code.

## Features

| Feature                                                                                                                                                                                                                                                  | Status    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| **IDE basics** from OpenIDEA: changed files, commits, branches, Ctrl+click, highlighting, errors and warnings, search                                                                                                                                    | Available |
| **JetBrains compatibility**: IntelliJ keymap, import of a JetBrains `settings.zip` and recent projects                                                                                                                                                   | Available |
| **Lighter workbench**: features outside the workflow are not activated; a dock with the integrations' official coloured icons                                                                                                                            | Available |
| **Simple review**: every changed file against the merge request's target branch, highlighted in the real code file, Ctrl+click still works                                                                                                               | Available |
| **Inline comments sent to the agent**: select code and comment it in place; edit or delete the comments, then send them all at once to the Claude Code session working on the files (one session per worktree)                                           | Available |
| **Viewed files**: a file marked viewed stays viewed until a new commit changes it, as in a GitLab merge request                                                                                                                                          | Available |
| **AI review**: Review with AI asks the agent for a review plan with files sorted by risk, trivial files folded, and short explanations inserted between the lines of code                                                                                | Available |
| **Test mode**: each test body is shown as one line saying what the test checks                                                                                                                                                                           | Available |
| **Simple view**: one bar with files, Git, the review, the sessions and GitLab; the rest of the IDE one click away                                                                                                                                        | Available |
| **Claude sessions**: a Sessions window in Claude desktop's style, conversations that look like Claude desktop's (in the IDE's theme), and Claude's 5-hour usage as a ring that turns blue, yellow, orange then red, with the weekly limit one click away | Available |
| **GitLab** (gitlab.com or self-hosted): the open merge requests and issues, their description and comments, and a box to comment, through the [glab](https://gitlab.com/gitlab-org/cli) CLI                                                              | Available |
| **The agent drives the IDE over MCP**: `show_review_plan`, `annotate_code`, `clear_annotations`, `show_tasks`, `update_task`                                                                                                                             | Available |

### A closer look

<table>
  <tr>
    <td width="50%"><img src=".github/readme/ai-review.png" alt="AI review: files sorted by risk, notes between the lines, comments sent to the agent"><br><sub><b>AI review</b>: files sorted by risk, the agent's notes between the lines, your comments sent back to it.</sub></td>
    <td width="50%"><img src=".github/readme/gitlab.png" alt="GitLab window beside a Claude session"><br><sub><b>GitLab</b>: a merge request and its comments beside the session that wrote it.</sub></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/readme/test-mode.png" alt="Test mode: each test as one line"><br><sub><b>Test mode</b>: each test reads as one line saying what it checks.</sub></td>
    <td width="50%" valign="top"><img src=".github/readme/usage.png" alt="Claude usage ring and its popup"><br><sub><b>Claude usage</b>: the 5-hour ring; a click shows the 5-hour and weekly limits.</sub></td>
  </tr>
</table>

### GitLab setup

PromenADE talks to GitLab through `glab`, so your token stays with glab:

```sh
glab auth login --hostname gitlab.example.com   # your instance, once
```

The GitLab window then finds the project from the repository's Git remote.

## Download

Installers for Windows (`.exe`, `.msi`) and Linux (`.AppImage`, `.deb`, `.rpm`) are on the
[releases page](https://github.com/antoinemairesse/PromenADE/releases/latest). They are not
signed: Windows SmartScreen asks to confirm (_More info › Run anyway_).

To release a version, push a tag `promenade-v<version>`
(`git tag promenade-v0.2.0 && git push origin promenade-v0.2.0`), or run the _PromenADE release_
workflow with the version: it builds both platforms and publishes the release.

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
- PromenADE's backend commands live in their own files too: `crates/ide-host/src/ops/gitlab.rs`
  (`glab api`), registered with one line each in `ops/mod.rs`; `src/bindings.ts` and
  `src-tauri/tests/commands.snap` are regenerated by `pnpm gen:bindings`.
- Upstream screens are restyled from `ade-*` (`ade-claude-look`, `ade-simple`) with CSS that
  targets their CSS-module class names, without editing upstream files.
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
pnpm vitest run src/features/ade- src/ui/icons.test.tsx src/workbench/TitleBar.test.tsx
cargo test -p ide-host --lib ops::gitlab
```

## License

[Apache 2.0](LICENSE), like OpenIDEA. PromenADE is based on OpenIDEA by its contributors (see
[NOTICE](NOTICE)); bundled third-party assets are listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

<sub>Not affiliated with OpenIDEA or JetBrains. IntelliJ IDEA is a trademark of JetBrains s.r.o.</sub>
