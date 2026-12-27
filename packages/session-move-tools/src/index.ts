/**
 * Host half of `@dynastxu/dsh-session-move-tools`.
 *
 * Registers the model-facing `move_session_workspace` tool. The component row is
 * disabled by default and can be enabled by the user. The tool moves the
 * calling conversation's own workspace through the bundled upstream
 * `dsh-session-relocate` plugin, optionally moving subagent conversations too.
 */
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import z from "@deepseek-ai/schemastery";
import type { Context } from "@deepseek-ai/cordis";
import {
  canonicalizePath,
  isSandboxMode,
  isStrictSubfolder,
  modeSatisfies,
  requiredModeFor,
  samePath,
  type SandboxMode,
} from "./policy";
import {
  captureMoveBridge,
  type DeferredWorkingDirectoryChange,
  type MoveBridge,
  type MoveBridgeOptions,
  type MoveRequest,
} from "./upstream-bridge";

/** Plugin name used in Loader diagnostics. */
export const name = "session-move-tools";

/** Services required by the move tool component. */
export const inject = ["tools", "workspaceRegistry", "sessionPersistence"] as const;

/** Tool name offered to the model while this component is enabled. */
export const MOVE_WORKSPACE_TOOL_NAME = "move_session_workspace";

/** Component settings. The field is live so toggling it does not restart the component. */
export interface Config {
  autoCreateWorkspace: boolean;
}

export const Config = z.object({
  autoCreateWorkspace: z.boolean().default(true).volatile(),
}) as unknown as z<Config>;

interface VolatileLike<T> {
  get(): T;
}

interface SessionLike {
  readonly id?: unknown;
  readonly header?: { readonly cwd?: unknown };
  append?(type: string, data: Record<string, unknown>): unknown;
}

interface AgentLike {
  readonly id?: unknown;
  readonly session?: SessionLike;
  inject?(message: unknown): void;
}

interface SessionEventLike {
  readonly type?: unknown;
  readonly data?: unknown;
}

interface ToolRunContextLike {
  readonly agent?: unknown;
  readonly callId?: unknown;
  readonly rootCallId?: unknown;
  readonly parent?: unknown;
  readonly signal?: AbortSignal;
}

interface ContentBlockText {
  readonly type: "text";
  readonly text: string;
}

interface ToolDefinitionLike {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly host: string;
  readonly output: {
    readonly schema: Record<string, unknown>;
    render(args: unknown, value: unknown): ContentBlockText[];
  };
  execute(args: unknown, exec: ToolRunContextLike): Promise<Record<string, unknown>>;
}

interface ToolsLike {
  register(tool: ToolDefinitionLike): unknown;
}

interface WorkspaceEntityLike {
  readonly id?: unknown;
  readonly path?: unknown;
  readonly defaultEnvironmentId?: unknown;
}

interface WorkspaceRegistryLike {
  list(): readonly WorkspaceEntityLike[];
  readonly environments?: {
    mainDirectory?(id: unknown): string | undefined;
  };
}

interface SandboxPolicyLike {
  resolve(request: { readonly session?: unknown }): {
    readonly mode?: unknown;
    readonly workspaceRoot?: unknown;
  };
}

interface ApprovalLike {
  request(request: {
    readonly agent: unknown;
    readonly toolName: string;
    readonly callId: unknown;
    readonly reason: string;
    readonly signal?: AbortSignal;
  }): Promise<string>;
}

interface WorkingDirectoryLike {
  get(session: unknown): string | undefined;
}

interface PluginContextLike {
  readonly tools: ToolsLike;
  readonly workspaceRegistry: WorkspaceRegistryLike;
  readonly logger?: { warn?(message: string): void };
  get?(name: string): unknown;
  on?(
    event: "session/event",
    listener: (session: SessionLike, event: SessionEventLike) => void,
  ): (() => void) | undefined;
}

/** Test seam for replacing the upstream relocation bridge. */
export interface MoveToolOptions {
  readonly getBridge?: () => Promise<MoveBridge>;
}

/** Read a boolean field that may be a live volatile accessor or a plain value. */
function liveBoolean(field: unknown, fallback: boolean): boolean {
  if (typeof field === "boolean") return field;
  if (field !== null && typeof field === "object") {
    const getter = (field as Partial<VolatileLike<unknown>>).get;
    if (typeof getter === "function") {
      const value = getter.call(field);
      if (typeof value === "boolean") return value;
    }
  }
  return fallback;
}

interface ParsedArgs {
  readonly targetInput: string;
  readonly includeChildren: boolean;
}

function parseArgs(args: unknown): ParsedArgs {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("invalid arguments: expected an object");
  }
  const record = args as Record<string, unknown>;
  const target = record.target_path;
  if (typeof target !== "string" || target.trim().length === 0) {
    throw new Error("invalid arguments: target_path must be a non-empty string");
  }
  const include = record.include_children;
  if (include !== undefined && typeof include !== "boolean") {
    throw new Error("invalid arguments: include_children must be a boolean");
  }
  return { targetInput: target.trim(), includeChildren: include ?? true };
}

async function workspaceCanonicalPath(
  registry: WorkspaceRegistryLike,
  entity: WorkspaceEntityLike,
): Promise<string | undefined> {
  let raw: string | undefined;
  if (typeof entity.path === "string" && entity.path.length > 0) raw = entity.path;
  else {
    const environments = registry.environments;
    if (environments !== undefined && typeof environments.mainDirectory === "function") {
      const directory = environments.mainDirectory(entity.defaultEnvironmentId);
      if (typeof directory === "string" && directory.length > 0) raw = directory;
    }
  }
  return raw === undefined ? undefined : canonicalizePath(raw);
}

async function findWorkspaceForTarget(
  registry: WorkspaceRegistryLike,
  targetPath: string,
): Promise<WorkspaceEntityLike | undefined> {
  for (const entity of registry.list()) {
    const entityPath = await workspaceCanonicalPath(registry, entity);
    if (entityPath !== undefined && samePath(entityPath, targetPath)) return entity;
  }
  return undefined;
}

async function ensurePermission(
  ctx: PluginContextLike,
  exec: ToolRunContextLike,
  session: unknown,
  targetPath: string,
  requiredMode: SandboxMode,
): Promise<void> {
  const policy = ctx.get?.("sandboxPolicy") as SandboxPolicyLike | undefined;
  const rawMode = policy?.resolve({ session }).mode;
  const currentMode: SandboxMode = isSandboxMode(rawMode) ? rawMode : "workspace-write";
  if (modeSatisfies(currentMode, requiredMode)) return;
  const approval = ctx.get?.("approval") as ApprovalLike | undefined;
  if (
    approval === undefined ||
    typeof approval.request !== "function" ||
    exec.agent === undefined
  ) {
    throw new Error(
      `moving this conversation to ${targetPath} requires ${requiredMode} permission, but no approval service is available`,
    );
  }
  const outcome = await approval.request({
    agent: exec.agent,
    toolName: MOVE_WORKSPACE_TOOL_NAME,
    callId: exec.callId,
    reason: `allow ${MOVE_WORKSPACE_TOOL_NAME} to move this conversation to ${targetPath} (requires ${requiredMode} permissions)`,
    ...(exec.signal === undefined ? {} : { signal: exec.signal }),
  });
  if (outcome === "allowed-once") return;
  if (outcome === "cancelled") exec.signal?.throwIfAborted();
  if (outcome === "rejected") {
    throw new Error(
      `the user rejected moving this conversation to ${targetPath} with ${requiredMode} permissions; it stays in its current workspace`,
    );
  }
  throw new Error(
    `moving this conversation to ${targetPath} requires ${requiredMode} permission, but approval is unavailable`,
  );
}

function sessionDirectory(ctx: PluginContextLike, session: SessionLike): string | undefined {
  const workingDirectory = ctx.get?.("workingDirectory") as WorkingDirectoryLike | undefined;
  const directory = workingDirectory?.get?.(session) ?? session.header?.cwd;
  return typeof directory === "string" && directory.length > 0 ? directory : undefined;
}

/** Queue the same model-visible notice `workingDirectory.set` would queue. */
function injectDirectoryNotice(
  ctx: PluginContextLike,
  change: DeferredWorkingDirectoryChange,
  previous: string | undefined,
): void {
  const agent = change.agent as AgentLike | undefined;
  const session = agent?.session;
  if (session === undefined || typeof agent?.inject !== "function") return;
  if (previous === undefined || samePath(previous, change.path)) return;
  try {
    agent.inject({
      id: randomUUID(),
      role: "user",
      content: [
        {
          type: "text",
          text: `The working directory changed from ${JSON.stringify(previous)} to ${JSON.stringify(change.path)}.`,
        },
      ],
      source: { kind: "working-directory" },
    });
  } catch (error: unknown) {
    ctx.logger?.warn?.(
      `session-move-tools: could not queue the working-directory notice: ${String(error)}`,
    );
  }
}

function commitDeferredWorkingDirectoryEvents(
  ctx: PluginContextLike,
  changes: readonly DeferredWorkingDirectoryChange[],
): void {
  for (const change of changes) {
    const agent = change.agent as AgentLike | undefined;
    const session = agent?.session;
    if (session === undefined || typeof session.append !== "function") continue;
    const previous = sessionDirectory(ctx, session);
    if (previous !== undefined && samePath(previous, change.path)) continue;
    try {
      session.append("workspace-root/change", { cwd: change.path });
    } catch (error: unknown) {
      ctx.logger?.warn?.(
        `session-move-tools: could not commit the working-directory change to ${change.path}: ${String(error)}`,
      );
    }
  }
}

/**
 * A `workspace-root/change` event aborts the active PTC program by design. When
 * the move tool itself runs inside one, commit the event just after that root
 * program's `tool/result` is recorded (its call is no longer active), so the
 * move reports success and the next model step still starts in the new folder.
 */
function commitAfterRootResult(
  ctx: PluginContextLike,
  sessionId: string,
  rootCallId: string,
  changes: readonly DeferredWorkingDirectoryChange[],
  pendingDirectories: Map<string, string>,
): void {
  const active: { completed: boolean; dispose?: (() => void) | undefined } = { completed: false };
  const finish = (): void => {
    if (active.completed) return;
    active.completed = true;
    active.dispose?.();
    // `tool/result` is still being published here; Session.append refuses a
    // reentrant append until that publication stack unwinds. The microtask
    // runs before the next pre-step assembly, so the new directory is visible
    // to the next model step and PTC resets its retained environment.
    queueMicrotask(() => {
      commitDeferredWorkingDirectoryEvents(ctx, changes);
      for (const change of changes) {
        const changeSession = (change.agent as AgentLike | undefined)?.session;
        if (typeof changeSession?.id === "string") {
          pendingDirectories.delete(changeSession.id);
        }
      }
    });
  };
  active.dispose = ctx.on?.("session/event", (session, event) => {
    if (active.completed || session.id !== sessionId || event.type !== "tool/result") return;
    const data = event.data as { readonly message?: { readonly toolCallId?: unknown } } | undefined;
    if (data?.message?.toolCallId !== rootCallId) return;
    finish();
  });
}

/**
 * Build the `move_session_workspace` tool definition.
 * @param ctx - Host services the tool reads.
 * @param config - Component config; autoCreateWorkspace is a live volatile field.
 * @param options - Optional bridge override for tests.
 */
export function createMoveTool(
  ctx: PluginContextLike,
  config: Config,
  options: MoveToolOptions = {},
): ToolDefinitionLike {
  let bridgePromise: Promise<MoveBridge> | undefined;
  const getBridge =
    options.getBridge ??
    ((): Promise<MoveBridge> => {
      if (bridgePromise === undefined) {
        bridgePromise = captureMoveBridge(ctx).catch((error: unknown) => {
          bridgePromise = undefined;
          throw error;
        });
      }
      return bridgePromise;
    });
  // Consecutive moves inside one PTC program commit their directory events
  // only after the program ends; this tracks the effective destination for
  // validation and notice chains in the meantime.
  const pendingDirectories = new Map<string, string>();
  return {
    name: MOVE_WORKSPACE_TOOL_NAME,
    description:
      "Move this conversation, and optionally its subagent conversations, to another workspace folder. " +
      "Use only when the user asks to move this conversation to another workspace or folder. " +
      "Moving inside the current workspace needs only normal workspace access; moving elsewhere requires full-access permission or user approval.",
    host: "independent",
    parameters: {
      type: "object",
      properties: {
        target_path: {
          type: "string",
          description:
            "Destination folder for the conversation. An absolute path, or a path relative to the current workspace root.",
        },
        include_children: {
          type: "boolean",
          description:
            "Whether to also move subagent conversations that belong to this conversation. Defaults to true.",
        },
      },
      required: ["target_path"],
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          message: { type: "string" },
          targetPath: { type: "string" },
          includeChildren: { type: "boolean" },
          targetWorkspaceId: { type: "string" },
        },
        required: ["message", "targetPath", "includeChildren"],
      },
      render(_args: unknown, value: unknown): ContentBlockText[] {
        const record = value as { message?: unknown } | null;
        return [
          {
            type: "text",
            text: typeof record?.message === "string" ? record.message : "Session workspace moved.",
          },
        ];
      },
    },
    async execute(args: unknown, exec: ToolRunContextLike): Promise<Record<string, unknown>> {
      const { targetInput, includeChildren } = parseArgs(args);
      const agent = exec.agent as AgentLike | undefined;
      const session = agent?.session;
      const sessionId =
        typeof session?.id === "string"
          ? session.id
          : typeof agent?.id === "string"
            ? agent.id
            : undefined;
      if (agent === undefined || session === undefined || sessionId === undefined) {
        throw new Error("move_session_workspace requires a calling agent session");
      }
      const workingDirectory = ctx.get?.("workingDirectory") as WorkingDirectoryLike | undefined;
      const rawCwd =
        pendingDirectories.get(sessionId) ??
        workingDirectory?.get?.(session) ??
        session.header?.cwd;
      if (typeof rawCwd !== "string" || rawCwd.length === 0) {
        throw new Error("this conversation has no working directory to move");
      }
      const currentRoot = await canonicalizePath(rawCwd);
      const targetResolved = isAbsolute(targetInput)
        ? resolve(targetInput)
        : resolve(rawCwd, targetInput);
      const targetPath = await canonicalizePath(targetResolved);
      if (samePath(currentRoot, targetPath)) {
        throw new Error(`this conversation is already in ${targetPath}`);
      }
      const inside = isStrictSubfolder(currentRoot, targetPath);
      const requiredMode = requiredModeFor(inside);
      try {
        const info = await stat(targetPath);
        if (!info.isDirectory()) throw new Error(`target path is not a directory: ${targetPath}`);
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const existing = await findWorkspaceForTarget(ctx.workspaceRegistry, targetPath);
      let request: MoveRequest;
      if (existing !== undefined) {
        if (typeof existing.id !== "string") throw new Error("the target workspace has no id");
        request = { sessionId, targetWorkspaceId: existing.id, includeChildren };
      } else {
        const autoCreate = liveBoolean(
          (config as { autoCreateWorkspace?: unknown } | undefined)?.autoCreateWorkspace,
          true,
        );
        if (!autoCreate) {
          throw new Error(
            `${targetPath} is not a registered workspace, and automatic workspace creation is disabled. ` +
              "Ask the user to add it as a workspace, or enable the 'Automatically create workspaces' setting for session-move-tools.",
          );
        }
        request = { sessionId, targetPath, includeChildren };
      }
      await ensurePermission(ctx, exec, session, targetPath, requiredMode);
      const bridge = await getBridge();
      const rootCallId = typeof exec.rootCallId === "string" ? exec.rootCallId : undefined;
      const nestedProgramCall =
        exec.parent !== undefined ||
        (typeof exec.callId === "string" &&
          typeof exec.rootCallId === "string" &&
          exec.callId !== exec.rootCallId);
      const deferDirectory =
        nestedProgramCall && rootCallId !== undefined && typeof ctx.on === "function";
      const deferredChanges: DeferredWorkingDirectoryChange[] = [];
      const bridgeOptions: MoveBridgeOptions | undefined = deferDirectory
        ? {
            deferWorkingDirectorySync: (change) => {
              deferredChanges.push(change);
              const changeSession = (change.agent as AgentLike | undefined)?.session;
              const changeSessionId =
                typeof changeSession?.id === "string" ? changeSession.id : undefined;
              const previous =
                (changeSessionId === undefined
                  ? undefined
                  : pendingDirectories.get(changeSessionId)) ??
                (changeSession === undefined ? undefined : sessionDirectory(ctx, changeSession));
              injectDirectoryNotice(ctx, change, previous);
              if (changeSessionId !== undefined) {
                pendingDirectories.set(changeSessionId, change.path);
              }
            },
          }
        : undefined;
      const result = await bridge(request, bridgeOptions);
      if (deferDirectory && rootCallId !== undefined && deferredChanges.length > 0) {
        commitAfterRootResult(ctx, sessionId, rootCallId, deferredChanges, pendingDirectories);
      }
      if (result.ok !== true) {
        const message =
          typeof result.message === "string"
            ? result.message
            : `moving the conversation failed (${String(result.code ?? "unknown")})`;
        throw new Error(message);
      }
      let message = `Moved this conversation to ${targetPath}.`;
      if (includeChildren) message += " Child conversations were included.";
      if (result.applied === "pending") {
        message += ` Workspace membership is pending${typeof result.pendingReason === "string" ? `: ${result.pendingReason}` : "."}`;
      }
      const children = result.children as { failed?: unknown } | undefined;
      if (typeof children?.failed === "number" && children.failed > 0) {
        message += ` ${String(children.failed)} child conversation(s) failed to move.`;
      }
      return {
        message,
        targetPath,
        includeChildren,
        ...(typeof result.targetWorkspaceId === "string"
          ? { targetWorkspaceId: result.targetWorkspaceId }
          : {}),
      };
    },
  };
}

/**
 * Register `move_session_workspace` with the Host tool registry.
 * @param ctx - Host context carrying tools, workspaces, and session persistence.
 * @param config - Component config; autoCreateWorkspace is a live volatile field.
 */
export function apply(ctx: Context, config: Config): void {
  const api = ctx as unknown as PluginContextLike;
  api.tools.register(createMoveTool(api, config));
}
