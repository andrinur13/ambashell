# Contributing to AmbaShell

Thanks for helping. AmbaShell aims to stay fast, small and local-first — the
bar for new dependencies and new abstractions is deliberately high.

## Setup

```bash
npm install
npm run tauri dev
```

## Before you open a pull request

```bash
npm run check                  # tsc + frontend tests
cd src-tauri && cargo fmt && cargo clippy && cargo test
```

CI runs the same checks on macOS, Windows and Linux.

## Project layout

```
src/                  React frontend
  lib/                types, typed command wrappers, PTY event bus, themes, shortcuts
  components/         UI components; Terminal.tsx owns xterm.js
src-tauri/src/
  lib.rs              Tauri commands — the entire IPC surface
  session.rs          PTY and SSH process management
  db.rs               SQLite persistence
  creds.rs            OS keychain access
  ssh_config.rs       ~/.ssh/config import
```

## Rules that aren't negotiable

- **No plaintext secrets.** Passwords go to the OS keychain and nowhere else. They never reach SQLite, logs, exports or the frontend at all — the backend types them into the PTY itself.
- **Never trust terminal output.** Everything after authentication is written by the remote host. Don't let it trigger an action that releases a secret; `ends_with_prompt` and `AUTH_WINDOW` in `session.rs` exist for this reason.
- **No shell interpolation.** SSH arguments are separate argv entries. If you need a new `ssh` option, add it as its own `cmd.arg(...)`.
- **Host key verification stays on.** Never add `StrictHostKeyChecking=no` or a custom `UserKnownHostsFile` default.
- **Minimum Tauri permissions.** Adding a capability needs a reason in the PR description.
- **Every visible control works.** No placeholder buttons.

## Dependencies

Adding one needs a justification: what it does, why a few lines of our own
won't, and what it costs in bundle size. Stdlib and platform features first.

## Commits

Conventional-ish prefixes are welcome (`feat:`, `fix:`, `perf:`, `docs:`) but
a clear sentence matters more.
