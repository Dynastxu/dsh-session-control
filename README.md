# Session control components

English | [中文](README.zh.md)

Session control is a suite of session-control components for DeepSeek Harness.

## What it does

### Pause and conversation monitor

Pause a running conversation and the subagents working for it safely: they stop before the next request and can continue from the same point later. A small bar in the title bar (or floating in a browser tab) shows which conversations are waiting for you, running, paused, or finished but unread, and lets you pause, continue, or stop them one by one or together. The `/pause` command offers the same controls from the input box.

### Cross-workspace relocation

Move a conversation from one workspace to another through the sidebar menu, by drag-and-drop, in bulk with multi-select, or from the workspace chip above the input box. Open and running conversations can be moved as well. This component uses the upstream [dsh-session-relocate](https://github.com/DDDMUC/dsh-session-relocate) package; only its settings row key is adapted so its settings appear on the `session-move` component page (its bundle-level settings registration is omitted so other components can add their own without conflict). See the upstream repository for details.

### Session move tools (off by default)

An optional tool lets a conversation move itself to another workspace folder, optionally taking its subagent conversations with it. Moving to a subfolder of the current workspace needs no extra permission; moving elsewhere requires full-access permission or the user's approval. A component setting, on by default, allows an unknown target folder to be created and registered as a new workspace automatically. Enable this component in Plugins to make the tool available.

## Files

| File                                            | Role                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `packages/session-pause/`                       | The pause and conversation monitor component.                           |
| `packages/session-move-tools/`                  | The optional model tool for moving a conversation's workspace.          |
| `cordis.patch.yml`, `locale/*.json`, `icon.svg` | Bundle metadata and the registration of the components.                 |
| `THIRD_PARTY_NOTICES.md`                        | License and attribution for the bundled `dsh-session-relocate` package. |
| `src/index.ts`, `lib/`                          | Empty bundle entry and built artifacts.                                 |
| `test/`                                         | Behavior and package layout tests.                                      |

## Development

```sh
pnpm build         # build the component packages, then the bundle entry
pnpm typecheck     # TypeScript check
pnpm lint          # oxlint
pnpm format        # oxfmt
pnpm test          # vitest
pnpm check         # typecheck + lint + format:check + build + test
```

The root package is a bundle only. All components are included in the published tarball through `dependencies` + `bundledDependencies`: the local `@dynastxu/dsh-session-pause` and `@dynastxu/dsh-session-move-tools` packages and the upstream `dsh-session-relocate` package. Before build and pack, `scripts/patch-relocate-client.mjs` rewrites the upstream client's Plugins-page settings key to this bundle's `session-move` row and removes its bundle-level settings registration (so other components can add settings without conflict); all other upstream code stays unchanged. `pnpm pack` rewrites `workspace:*` to the component's actual version, so release with `pnpm pack`/`pnpm publish` rather than `npm pack`. The DSH packages in `devDependencies` are type-only and track the current DSH release line.
