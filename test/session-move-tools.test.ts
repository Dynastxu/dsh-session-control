/**
 * session-move-tools: path permission rules, the move tool's policy and
 * workspace-creation setting, and the in-process upstream bridge capture.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  Config,
  MOVE_WORKSPACE_TOOL_NAME,
  createMoveTool,
  type Config as MoveToolsConfig,
} from "../packages/session-move-tools/src/index";
import {
  canonicalizePath,
  isStrictSubfolder,
  modeSatisfies,
  requiredModeFor,
} from "../packages/session-move-tools/src/policy";
import {
  captureMoveBridge,
  type DeferredWorkingDirectoryChange,
  type MoveRequest,
} from "../packages/session-move-tools/src/upstream-bridge";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workspace(): { root: string; child: string; outside: string } {
  const base = mkdtempSync(join(tmpdir(), "session-move-tools-"));
  tempDirs.push(base);
  const root = join(base, "workspace");
  const child = join(root, "nested");
  const outside = join(base, "outside");
  mkdirSync(child, { recursive: true });
  mkdirSync(outside, { recursive: true });
  return { root, child, outside };
}

type Ctx = Parameters<typeof createMoveTool>[0];

interface HarnessOptions {
  readonly root: string;
  readonly mode?: string;
  readonly approvalOutcome?: string;
  readonly workspaces?: readonly { readonly id: string; readonly path?: string }[];
}

function harness(options: HarnessOptions) {
  const approvals: unknown[] = [];
  const ctx = {
    tools: { register: () => undefined },
    workspaceRegistry: {
      list: () => options.workspaces ?? [],
      environments: { mainDirectory: () => undefined },
    },
    get(name: string): unknown {
      if (name === "workingDirectory") return { get: () => options.root };
      if (name === "sandboxPolicy")
        return { resolve: () => ({ mode: options.mode ?? "workspace-write" }) };
      if (name === "approval") {
        return {
          request: (request: unknown) => {
            approvals.push(request);
            return Promise.resolve(options.approvalOutcome ?? "allowed-once");
          },
        };
      }
      return undefined;
    },
  } as unknown as Ctx;
  return { ctx, approvals };
}

function execution(root: string) {
  return {
    agent: { id: "session-1", session: { id: "session-1", header: { cwd: root } } },
    callId: "call-1",
    signal: new AbortController().signal,
  };
}

function recordingBridge(
  response: Record<string, unknown> = { ok: true, targetWorkspaceId: "ws-target", applied: "live" },
) {
  const requests: MoveRequest[] = [];
  return {
    requests,
    getBridge: () =>
      Promise.resolve(async (request: MoveRequest) => {
        requests.push(request);
        return response;
      }),
  };
}

const plainConfig: MoveToolsConfig = { autoCreateWorkspace: true };

describe("session-move-tools policy", () => {
  it("requires normal access inside the workspace and full access outside", () => {
    expect(requiredModeFor(true)).toBe("workspace-write");
    expect(requiredModeFor(false)).toBe("danger-full-access");
    expect(modeSatisfies("workspace-write", "workspace-write")).toBe(true);
    expect(modeSatisfies("workspace-write", "danger-full-access")).toBe(false);
    expect(modeSatisfies("danger-full-access", "workspace-write")).toBe(true);
    expect(modeSatisfies("read-only", "workspace-write")).toBe(false);
  });

  it("recognizes strict subfolders only", () => {
    const { root, child, outside } = workspace();
    expect(isStrictSubfolder(root, child)).toBe(true);
    expect(isStrictSubfolder(root, root)).toBe(false);
    expect(isStrictSubfolder(root, outside)).toBe(false);
    expect(isStrictSubfolder(root, resolve(root, "..", "outside"))).toBe(false);
  });

  it("canonicalizes missing descendants through their existing ancestor", async () => {
    const { root } = workspace();
    const missing = join(root, "future", "workspace");
    expect(await canonicalizePath(missing)).toBe(
      resolve(await canonicalizePath(root), "future", "workspace"),
    );
  });
});

describe("move_session_workspace tool", () => {
  it("moves into a subfolder of the current workspace without approval", async () => {
    const { root, child } = workspace();
    const { ctx, approvals } = harness({ root });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    expect(tool.name).toBe(MOVE_WORKSPACE_TOOL_NAME);
    const value = await tool.execute({ target_path: "nested" }, execution(root));
    expect(approvals).toHaveLength(0);
    expect(bridge.requests).toEqual([
      { sessionId: "session-1", targetPath: await canonicalizePath(child), includeChildren: true },
    ]);
    expect(value).toMatchObject({
      targetPath: await canonicalizePath(child),
      includeChildren: true,
      targetWorkspaceId: "ws-target",
    });
  });

  it("passes include_children=false through", async () => {
    const { root } = workspace();
    const { ctx } = harness({ root });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    const value = await tool.execute(
      { target_path: "nested", include_children: false },
      execution(root),
    );
    expect(bridge.requests[0]?.includeChildren).toBe(false);
    expect(value.includeChildren).toBe(false);
  });

  it("asks for approval before moving outside the workspace", async () => {
    const { root, outside } = workspace();
    const { ctx, approvals } = harness({ root });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    await tool.execute({ target_path: outside }, execution(root));
    expect(approvals).toHaveLength(1);
    expect(JSON.stringify(approvals[0])).toContain("danger-full-access");
    expect(bridge.requests[0]?.targetPath).toBe(await canonicalizePath(outside));
  });

  it("does not move when the user rejects the outside move", async () => {
    const { root, outside } = workspace();
    const { ctx } = harness({ root, approvalOutcome: "rejected" });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    await expect(tool.execute({ target_path: outside }, execution(root))).rejects.toThrow(
      /rejected/u,
    );
    expect(bridge.requests).toHaveLength(0);
  });

  it("moves outside without approval under danger-full-access", async () => {
    const { root, outside } = workspace();
    const { ctx, approvals } = harness({ root, mode: "danger-full-access" });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    await tool.execute({ target_path: outside }, execution(root));
    expect(approvals).toHaveLength(0);
    expect(bridge.requests).toHaveLength(1);
  });

  it("uses an existing workspace id instead of creating one", async () => {
    const { root, outside } = workspace();
    const { ctx, approvals } = harness({
      root,
      mode: "danger-full-access",
      workspaces: [{ id: "ws-out", path: outside }],
    });
    const bridge = recordingBridge();
    const off: MoveToolsConfig = {
      autoCreateWorkspace: { get: () => false } as unknown as boolean,
    };
    const tool = createMoveTool(ctx, off, { getBridge: bridge.getBridge });
    await tool.execute({ target_path: outside }, execution(root));
    expect(approvals).toHaveLength(0);
    expect(bridge.requests[0]).toEqual({
      sessionId: "session-1",
      targetWorkspaceId: "ws-out",
      includeChildren: true,
    });
  });

  it("refuses an unknown target when automatic workspace creation is off", async () => {
    const { root, outside } = workspace();
    const { ctx } = harness({ root, mode: "danger-full-access" });
    const bridge = recordingBridge();
    const off: MoveToolsConfig = {
      autoCreateWorkspace: { get: () => false } as unknown as boolean,
    };
    const tool = createMoveTool(ctx, off, { getBridge: bridge.getBridge });
    await expect(tool.execute({ target_path: outside }, execution(root))).rejects.toThrow(
      /automatic workspace creation is disabled/u,
    );
    expect(bridge.requests).toHaveLength(0);
  });

  it("asks for workspace-write when a read-only session moves inside the workspace", async () => {
    const { root } = workspace();
    const { ctx, approvals } = harness({ root, mode: "read-only" });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    await tool.execute({ target_path: "nested" }, execution(root));
    expect(approvals).toHaveLength(1);
    expect(JSON.stringify(approvals[0])).toContain("workspace-write");
  });

  it("defers the workspace-root event inside a PTC program until the root result", async () => {
    const { root } = workspace();
    const target = await canonicalizePath(join(root, "nested"));
    const base = harness({ root });
    const listeners = new Set<(session: unknown, event: unknown) => void>();
    const notices: unknown[] = [];
    const appended: { type: string; data: unknown }[] = [];
    let publishing = false;
    const session = {
      id: "session-1",
      header: { cwd: root },
      append(type: string, data: unknown) {
        if (publishing) throw new Error("session append cannot reenter while publishing");
        appended.push({ type, data });
        return {};
      },
    };
    const agent = {
      id: "session-1",
      session,
      inject(message: unknown) {
        notices.push(message);
      },
    };
    Object.assign(base.ctx as object, {
      on(_event: string, listener: (session: unknown, event: unknown) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    const tool = createMoveTool(base.ctx, plainConfig, {
      getBridge: () =>
        Promise.resolve(async (_request, options) => {
          options?.deferWorkingDirectorySync?.({
            agent,
            path: target,
            commit: () => Promise.resolve(target),
          });
          return { ok: true, targetWorkspaceId: "ws-target", applied: "live" };
        }),
    });
    const value = await tool.execute(
      { target_path: "nested" },
      {
        agent,
        callId: "root-call:ptc:1",
        rootCallId: "root-call",
        parent: { token: "token" },
        signal: new AbortController().signal,
      },
    );
    expect(value.targetPath).toBe(target);
    expect(appended).toEqual([]);
    expect(notices).toEqual([
      {
        id: expect.any(String),
        role: "user",
        content: [
          {
            type: "text",
            text: `The working directory changed from ${JSON.stringify(root)} to ${JSON.stringify(target)}.`,
          },
        ],
        source: { kind: "working-directory" },
      },
    ]);
    expect(listeners.size).toBe(1);
    for (const listener of [...listeners]) {
      listener(session, { type: "tool/result", data: { message: { toolCallId: "other" } } });
    }
    expect(appended).toEqual([]);
    publishing = true;
    try {
      for (const listener of [...listeners]) {
        listener(session, { type: "tool/result", data: { message: { toolCallId: "root-call" } } });
      }
    } finally {
      publishing = false;
    }
    await Promise.resolve();
    expect(appended).toEqual([{ type: "workspace-root/change", data: { cwd: target } }]);
    expect(listeners.size).toBe(0);
  });

  it("tracks the pending directory and notice chain across consecutive moves", async () => {
    const { root } = workspace();
    const target = await canonicalizePath(join(root, "nested"));
    const self = await canonicalizePath(root);
    let projection = root;
    const listeners = new Set<(session: unknown, event: unknown) => void>();
    const notices: unknown[] = [];
    const appended: { type: string; data: unknown }[] = [];
    const session = {
      id: "session-1",
      header: { cwd: root },
      append(type: string, data: unknown) {
        appended.push({ type, data });
        if (type === "workspace-root/change") {
          projection = (data as { cwd: string }).cwd;
        }
        return {};
      },
    };
    const agent = {
      id: "session-1",
      session,
      inject(message: unknown) {
        notices.push(message);
      },
    };
    const ctx = {
      tools: { register: () => undefined },
      workspaceRegistry: { list: () => [], environments: {} },
      get(name: string): unknown {
        if (name === "workingDirectory") return { get: () => projection };
        if (name === "sandboxPolicy") {
          return { resolve: () => ({ mode: "danger-full-access" }) };
        }
        return undefined;
      },
      on(_event: string, listener: (session: unknown, event: unknown) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as Ctx;
    const requests: MoveRequest[] = [];
    const tool = createMoveTool(ctx, plainConfig, {
      getBridge: () =>
        Promise.resolve(async (request, options) => {
          requests.push(request);
          options?.deferWorkingDirectorySync?.({
            agent,
            path: request.targetPath ?? "",
            commit: () => Promise.resolve(request.targetPath),
          });
          return { ok: true, targetWorkspaceId: "ws-target", applied: "live" };
        }),
    });
    const exec = {
      agent,
      callId: "root-call:ptc:1",
      rootCallId: "root-call",
      parent: { token: "token" },
      signal: new AbortController().signal,
    };
    const first = await tool.execute({ target_path: "nested" }, exec);
    const second = await tool.execute({ target_path: root }, exec);
    expect(first.targetPath).toBe(target);
    expect(second.targetPath).toBe(self);
    expect(requests.map((request) => request.targetPath)).toEqual([target, self]);
    expect(notices).toEqual([
      expect.objectContaining({
        content: [
          {
            type: "text",
            text: `The working directory changed from ${JSON.stringify(root)} to ${JSON.stringify(target)}.`,
          },
        ],
      }),
      expect.objectContaining({
        content: [
          {
            type: "text",
            text: `The working directory changed from ${JSON.stringify(target)} to ${JSON.stringify(self)}.`,
          },
        ],
      }),
    ]);
    expect(appended).toEqual([]);
    for (const listener of [...listeners]) {
      listener(session, { type: "tool/result", data: { message: { toolCallId: "root-call" } } });
    }
    await Promise.resolve();
    expect(appended).toEqual([
      { type: "workspace-root/change", data: { cwd: target } },
      { type: "workspace-root/change", data: { cwd: self } },
    ]);
    expect(projection).toBe(self);
    expect(listeners.size).toBe(0);
  });

  it("rejects the current workspace, bad arguments, and missing agents", async () => {
    const { root } = workspace();
    const { ctx } = harness({ root });
    const bridge = recordingBridge();
    const tool = createMoveTool(ctx, plainConfig, { getBridge: bridge.getBridge });
    await expect(tool.execute({ target_path: root }, execution(root))).rejects.toThrow(
      /already in/u,
    );
    await expect(tool.execute({ target_path: "" }, execution(root))).rejects.toThrow(
      /target_path/u,
    );
    await expect(tool.execute({ target_path: "nested" }, {})).rejects.toThrow(/calling agent/u);
    expect(bridge.requests).toHaveLength(0);
  });

  it("exposes autoCreateWorkspace as a live volatile setting defaulting to true", () => {
    const shape = Config as unknown as {
      readonly dict?: {
        readonly autoCreateWorkspace?: {
          readonly meta?: { readonly volatile?: boolean; readonly default?: unknown };
        };
      };
    };
    expect(shape.dict?.autoCreateWorkspace?.meta?.volatile).toBe(true);
    expect(shape.dict?.autoCreateWorkspace?.meta?.default).toBe(true);
  });
});

describe("upstream relocation bridge capture", () => {
  it("captures a fake upstream /move route and invokes it in-process", async () => {
    const fakeApply = (ctx: unknown) => {
      const scoped = ctx as {
        inject(
          deps: readonly string[],
          callback: (scope: {
            effect(callback: () => unknown): () => void;
            webServer: { register(route: unknown): () => void };
          }) => void,
        ): void;
      };
      scoped.inject(["webServer"], (scope) => {
        scope.effect(() => {
          scope.webServer.register({
            path: "/api/custom/move",
            handler: async (req: unknown, res: unknown) => {
              const chunks: Buffer[] = [];
              for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
                string,
                unknown
              >;
              const response = res as {
                statusCode: number;
                setHeader(name: string, value: string): void;
                end(body: string): void;
              };
              response.statusCode = 200;
              response.setHeader("content-type", "application/json");
              response.end(JSON.stringify({ ok: true, echoed: body }));
            },
          });
        });
      });
    };
    const bridge = await captureMoveBridge({}, { apply: fakeApply });
    const result = await bridge({
      sessionId: "session-1",
      targetPath: "/tmp/next",
      includeChildren: false,
    });
    expect(result).toEqual({
      ok: true,
      echoed: { sessionId: "session-1", targetPath: "/tmp/next", includeChildren: false },
    });
  });

  it("defers workingDirectory.set from a move route until the caller commits it", async () => {
    const realSetCalls: unknown[][] = [];
    const agent = { session: { id: "session-1" } };
    const workingDirectory = {
      set(receivedAgent: unknown, path: string) {
        realSetCalls.push([receivedAgent, path]);
        return Promise.resolve(path);
      },
    };
    const fakeApply = (ctx: unknown) => {
      const scoped = ctx as {
        inject(
          deps: readonly string[],
          callback: (scope: {
            effect(callback: () => unknown): () => void;
            webServer: { register(route: unknown): () => void };
          }) => void,
        ): void;
      };
      scoped.inject(["webServer"], (scope) => {
        scope.effect(() => {
          scope.webServer.register({
            path: "/api/custom/move",
            handler: async (req: unknown, res: unknown) => {
              for await (const _chunk of req as AsyncIterable<Buffer>) {
                // Drain the request body before replying.
              }
              const service = (
                ctx as {
                  get(name: string): { set(agent: unknown, path: string): Promise<string> };
                }
              ).get("workingDirectory");
              const committed = await service.set(agent, "/tmp/next");
              const response = res as { statusCode: number; end(body: string): void };
              response.statusCode = 200;
              response.end(JSON.stringify({ ok: true, committed }));
            },
          });
        });
      });
    };
    const bridge = await captureMoveBridge(
      { get: (name: string) => (name === "workingDirectory" ? workingDirectory : undefined) },
      { apply: fakeApply },
    );
    const deferred: DeferredWorkingDirectoryChange[] = [];
    const result = await bridge(
      { sessionId: "session-1", targetPath: "/tmp/next", includeChildren: false },
      { deferWorkingDirectorySync: (change) => deferred.push(change) },
    );
    expect(result).toEqual({ ok: true, committed: "/tmp/next" });
    expect(realSetCalls).toEqual([]);
    expect(deferred).toHaveLength(1);
    expect(deferred[0]?.path).toBe("/tmp/next");
    await deferred[0]?.commit();
    expect(realSetCalls).toEqual([[agent, "/tmp/next"]]);
  });
});
