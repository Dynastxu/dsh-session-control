# 会话控制组件

[English](README.md) | 中文

本项目为 DeepSeek Harness 提供一组会话控制相关组件。

## 功能说明

### 安全暂停与对话监控

在对话运行过程中，可以安全地暂停当前对话及其正在工作的子智能体：它们会在下一次请求前停下，之后点击继续即可从停下的地方接着进行。标题栏（或浏览器标签页中的悬浮条）上的状态条会汇总哪些对话在等待你响应、正在运行、已暂停或已完成未查看，并可逐个或批量暂停、继续和停止。在输入框中也可以使用 `/pause` 命令完成同样的操作。

### 跨工作区会话搬移

通过侧边栏菜单、拖拽、多选批量，或输入框上方的工作区按钮，把对话从一个工作区移动到另一个工作区；打开中和正在运行的对话也可以搬移。该组件直接使用上游 [dsh-session-relocate](https://github.com/DDDMUC/dsh-session-relocate) 包，仅适配了设置项的组件行 key，让设置显示在 `session-move` 组件页（不再注册 bundle 级设置，避免与其他组件的设置冲突）；详细说明请见其仓库。

### 会话搬移工具（默认关闭）

可选的模型工具，让对话把自身移动到另一个工作区文件夹，并可选择是否连同子对话一起移动。移动到当前工作区的子文件夹无需额外权限；移动到其它位置需要完全访问权限，或由用户批准。组件设置“允许自动创建工作区”默认开启：目标文件夹尚未加入工作区时，会自动创建并注册为新工作区。在插件页启用该组件后模型即可使用此工具。

## 文件

| 文件                                            | 作用                                               |
| ----------------------------------------------- | -------------------------------------------------- |
| `packages/session-pause/`                       | 安全暂停与对话监控组件。                           |
| `packages/session-move-tools/`                  | 可选的模型工具：移动对话自身的工作区。             |
| `cordis.patch.yml`、`locale/*.json`、`icon.svg` | Bundle 元数据与各组件的注册。                      |
| `THIRD_PARTY_NOTICES.md`                        | 随包分发的 `dsh-session-relocate` 许可与来源声明。 |
| `src/index.ts`、`lib/`                          | 空的 bundle 入口与构建产物。                       |
| `test/`                                         | 行为与包布局测试。                                 |

## 开发

```sh
pnpm build         # 构建各组件包，再构建 bundle 入口
pnpm typecheck     # TypeScript 检查
pnpm lint          # oxlint
pnpm format        # oxfmt
pnpm test          # vitest
pnpm check         # typecheck + lint + format:check + build + test
```

根包只做 bundle。所有组件均通过 `dependencies` + `bundledDependencies` 打进发布 tarball：本地的 `@dynastxu/dsh-session-pause`、`@dynastxu/dsh-session-move-tools` 包和上游的 `dsh-session-relocate` 包。构建和打包前，`scripts/patch-relocate-client.mjs` 只会把上游客户端里插件设置页的 key 改写为本 bundle 的 `session-move` 行，并移除其 bundle 级设置注册（避免与其他组件的设置冲突），其余上游代码保持不变。`pnpm pack` 会把 `workspace:*` 改写成组件的实际版本，因此发布请使用 `pnpm pack`/`pnpm publish`，不要直接用 `npm pack`。`devDependencies` 中的 DSH 包只用于类型，并与当前 DSH 发行版本保持一致。
