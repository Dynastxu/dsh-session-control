/** In-process caller for the bundled upstream `dsh-session-relocate` move route. */
import { AsyncLocalStorage } from "node:async_hooks";
import { Readable } from "node:stream";

type UpstreamApply = (ctx: unknown, config: unknown) => void;

interface RouteLike {
  readonly path?: unknown;
  readonly handler?: unknown;
}

interface UpstreamModule {
  readonly apply?: UpstreamApply;
}

export interface MoveRequest {
  readonly sessionId: string;
  readonly targetWorkspaceId?: string;
  readonly targetPath?: string;
  readonly includeChildren: boolean;
}

/** One working-directory change the upstream plugin wanted to commit during a move. */
export interface DeferredWorkingDirectoryChange {
  /** Live agent whose session directory would change. */
  readonly agent: unknown;
  /** Canonical target directory. */
  readonly path: string;
  /** Perform the deferred `workingDirectory.set` call. */
  readonly commit: () => Promise<unknown>;
}

export interface MoveBridgeOptions {
  /**
   * Handle working-directory changes instead of letting upstream commit them
   * inside the move route. Called synchronously from `workingDirectory.set`,
   * so callers can queue notices before upstream merges them, and commit the
   * session event once the caller is ready.
   */
  readonly deferWorkingDirectorySync?: (change: DeferredWorkingDirectoryChange) => void;
}

export type MoveBridge = (
  request: MoveRequest,
  options?: MoveBridgeOptions,
) => Promise<Record<string, unknown>>;

export interface CaptureOptions {
  /** Test seam; production loads the bundled upstream plugin. */
  readonly apply?: UpstreamApply;
}

async function loadUpstreamApply(): Promise<UpstreamApply> {
  const specifier = "dsh-session-relocate";
  const module = (await import(specifier)) as UpstreamModule;
  if (typeof module.apply !== "function") {
    throw new Error("the bundled dsh-session-relocate package does not export apply()");
  }
  return module.apply;
}

/**
 * Mount the upstream relocation plugin against a capturing stand-in for
 * `webServer`, keep its `/move` route, and call that route in-process with a
 * synthetic request/response. The upstream plugin keeps its own host adapter,
 * transaction engine, child-session handling and recovery logic.
 */
export async function captureMoveBridge(
  realCtx: unknown,
  options: CaptureOptions = {},
): Promise<MoveBridge> {
  const applyUpstream = options.apply ?? (await loadUpstreamApply());
  const routes = new Map<string, RouteLike>();
  const deferredSync = new AsyncLocalStorage<{
    readonly report: (change: DeferredWorkingDirectoryChange) => void;
  }>();
  const fakeScope = {
    effect(callback: () => unknown): () => void {
      callback();
      return () => {};
    },
    webServer: {
      register(route: RouteLike): () => void {
        if (typeof route.path === "string") routes.set(route.path, route);
        return () => {};
      },
    },
    on(): () => void {
      return () => {};
    },
  };
  const realGet = (realCtx as { readonly get?: (name: string) => unknown }).get;
  const proxy = new Proxy(realCtx as object, {
    get(target, property) {
      if (property === "inject") {
        return (
          dependencies: readonly string[],
          callback: (scope: unknown) => unknown,
        ): unknown => {
          if (dependencies.includes("webServer")) return callback(fakeScope);
          return undefined;
        };
      }
      if (property === "get" && typeof realGet === "function") {
        return (name: string): unknown => {
          const service = realGet.call(realCtx, name);
          const deferral = deferredSync.getStore();
          if (
            name !== "workingDirectory" ||
            deferral === undefined ||
            service === null ||
            service === undefined
          ) {
            return service;
          }
          const realSet = (service as { readonly set?: unknown }).set;
          if (typeof realSet !== "function") return service;
          return new Proxy(service as object, {
            get(target, propertyName) {
              if (propertyName === "set") {
                return (
                  agent: unknown,
                  path: string,
                  signal?: AbortSignal,
                  host?: unknown,
                ): Promise<string> => {
                  deferral.report({
                    agent,
                    path,
                    commit: () =>
                      Promise.resolve(
                        (realSet as (...args: unknown[]) => unknown).call(
                          target,
                          agent,
                          path,
                          signal,
                          host,
                        ),
                      ),
                  });
                  // Upstream only uses the committed path to merge pending
                  // notices; the real commit happens when the caller commits.
                  return Promise.resolve(path);
                };
              }
              const value: unknown = Reflect.get(target, propertyName, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  // Upstream schedules a background recovery sweep on mount; this capture is not
  // the real plugin registration, so suppress only that synchronous scheduling.
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((..._args: unknown[]) => 0) as unknown as typeof setTimeout;
  try {
    applyUpstream(proxy, {});
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
  const moveRoute = [...routes.values()].find(
    (route) => typeof route.path === "string" && route.path.endsWith("/move"),
  );
  if (moveRoute === undefined || typeof moveRoute.handler !== "function") {
    throw new Error("the bundled dsh-session-relocate plugin did not register its /move route");
  }
  const handler = moveRoute.handler as (request: unknown, response: unknown) => unknown;
  return async (
    request: MoveRequest,
    bridgeOptions: MoveBridgeOptions = {},
  ): Promise<Record<string, unknown>> => {
    const stream = Readable.from([Buffer.from(JSON.stringify(request), "utf8")]);
    const req = stream as Readable & { method?: string };
    req.method = "POST";
    let statusCode = 500;
    let raw = "";
    let finish: () => void = () => {};
    const ended = new Promise<void>((resolveEnded) => {
      finish = resolveEnded;
    });
    const response = {
      get statusCode(): number {
        return statusCode;
      },
      set statusCode(value: number) {
        statusCode = value;
      },
      setHeader(_name: string, _value: unknown): void {},
      end(chunk?: unknown): void {
        if (chunk !== undefined)
          raw += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
        finish();
      },
    };
    const runHandler = async (): Promise<void> => {
      await Promise.resolve(handler(req, response));
      await ended;
    };
    const report = bridgeOptions.deferWorkingDirectorySync;
    if (report === undefined) await runHandler();
    else await deferredSync.run({ report }, runHandler);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        code: "bad-response",
        message: `relocation bridge returned HTTP ${String(statusCode)} without JSON`,
      };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        code: "bad-response",
        message: "relocation bridge returned an unexpected response",
      };
    }
    return parsed as Record<string, unknown>;
  };
}
