#!/usr/bin/env bash
# Builds PromenADE's installers on this machine, much faster than a plain `pnpm tauri build`:
#
# - Rust: 16 codegen units per crate instead of upstream's 1. With 1, the last crates (ide-host,
#   the app), the biggest, compile on a single core one after the other, which is most of the
#   build. The app is a few percent slower at most; the thin LTO stays.
# - TypeScript: checked with tsrs (TypeScript 7, native, on every core) instead of tsc.
# - Only the bundles asked for: `deb` by default (the AppImage and the rpm take minutes more).
#
#   scripts/promenade-build.sh              # .deb only (Ubuntu, Debian)
#   scripts/promenade-build.sh appimage     # or rpm, or deb,appimage; nsis or msi on Windows
#
# Then: sudo apt install ./target/release/bundle/deb/PromenADE_*.deb
set -euo pipefail
cd "$(dirname "$0")/.."

bundles="${1:-deb}"
export CARGO_PROFILE_RELEASE_CODEGEN_UNITS="${CARGO_PROFILE_RELEASE_CODEGEN_UNITS:-16}"
# No thin LTO: it re-optimises the whole program on one core while linking (11 minutes).
export CARGO_PROFILE_RELEASE_LTO="${CARGO_PROFILE_RELEASE_LTO:-false}"
# No updater artifacts: they need a signing key this build does not have.
config='{"build":{"beforeBuildCommand":"pnpm exec tsrs --noEmit && pnpm exec vite build && node scripts/check-webkit.ts"},"bundle":{"createUpdaterArtifacts":false}}'

pnpm install --frozen-lockfile
pnpm tauri build --bundles "$bundles" --config "$config"
