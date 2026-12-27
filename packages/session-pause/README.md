# @dynastxu/dsh-session-pause

Safe pause and conversation monitor component for DeepSeek Harness, bundled into `@dynastxu/dsh-session-control` through `bundledDependencies`.

- **Safe pause** — stops a running Session and its running subagents before their next model request at the `agent/pre-step` boundary, returns the claimed batch to the inbox, and records the turn as a user stop.
- **Continue** — sends one empty continuation receipt per stopped run; fired pauses survive a Host restart in the profile ledger.
- **Monitor bar** — `shell.overlay` status bar with per-row and bulk pause, continue, and stop.
- **`/pause` command** — `/pause`, `/pause off`, `/pause resume`, `/pause status`.

See the repository [README](../../README.md) for the component overview.
