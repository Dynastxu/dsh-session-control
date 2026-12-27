# @dynastxu/dsh-session-move-tools

Optional model tooling component bundled into `@dynastxu/dsh-session-control`. It is disabled by default.

When enabled, it registers the `move_session_workspace` tool:

- `target_path`: destination workspace folder, absolute or relative to the current workspace.
- `include_children`: whether subagent conversations of this conversation move too (defaults to `true`).

Moving inside the current workspace needs only normal workspace access; moving elsewhere requires full-access permission or user approval. The row setting **Automatically create workspaces** (default on) controls whether a target folder that is not yet a workspace is created and registered automatically. When off, the target must already be a workspace.
