/**
 * Artifact smoke test: the built browser half must execute inside the shell's
 * module-loader contract and expose the plugin object the client Loader
 * expects. The platform modules are stubbed; component rendering is not
 * exercised here.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("../packages/session-pause/lib/client.js", import.meta.url),
  "utf8",
);

/** The plugin object one registration factory returns. */
interface PluginLike {
  readonly inject: readonly string[];
  apply(ctx: unknown): void;
}

interface Registration {
  readonly id: string;
  readonly factory: (require: (id: string) => unknown) => unknown;
}

/** Minimal stand-ins for the platform modules the artifact requires. */
const platform: Record<string, unknown> = {
  react: {
    createElement: () => null,
    useState: <T>(value: T | (() => T)) => [
      typeof value === "function" ? (value as () => T)() : value,
      () => {},
    ],
    useRef: (value: unknown) => ({ current: value }),
    useEffect: () => {},
    useMemo: (factory: () => unknown) => factory(),
  },
  "@deepseek-ai/dsh-client-ui-primitives": new Proxy(
    {},
    {
      get: () =>
        function Primitive() {
          return null;
        },
    },
  ),
};

/**
 * Evaluate the artifact with the loader global installed.
 * @returns the registrations the artifact published.
 */
function load(artifact: string = source): Registration[] {
  const registrations: Registration[] = [];
  const holder = globalThis as { window?: unknown };
  const previous = holder.window;
  holder.window = {
    __ModuleLoader__: { load: (registration: Registration) => registrations.push(registration) },
  };
  try {
    new Function(artifact)();
  } finally {
    holder.window = previous;
  }
  return registrations;
}

describe("client artifact", () => {
  it("registers one module under the package id", () => {
    const registrations = load();
    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.id).toBe("@dynastxu/dsh-session-pause");
    expect(typeof registrations[0]?.factory).toBe("function");
  });

  it("exposes the plugin object and requires only platform modules", () => {
    const [registration] = load();
    const required: string[] = [];
    const plugin = registration?.factory((specifier) => {
      required.push(specifier);
      const module = platform[specifier];
      if (module === undefined) throw new Error(`unexpected platform module: ${specifier}`);
      return module;
    }) as PluginLike;
    expect(typeof plugin.apply).toBe("function");
    expect([...plugin.inject].sort()).toEqual([
      "locale",
      "remote",
      "remote.commands",
      "slots",
      "uiWorkspace",
    ]);
    expect([...required].sort()).toEqual(["@deepseek-ai/dsh-client-ui-primitives", "react"]);
  });

  it.each([false, true])(
    "lets voice input shadow the pause control whichever plugin registers first (%s)",
    (voiceFirst) => {
      const [registration] = load();
      const plugin = registration?.factory((specifier) => platform[specifier]) as PluginLike;
      const activity = "conversation.input.activity";
      const priorities = new Map<number, string>();
      const register = (priority: number, owner: string) => {
        if (priorities.has(priority)) throw new Error(`duplicate priority ${priority}`);
        priorities.set(priority, owner);
        return () => priorities.delete(priority);
      };
      const selected = () => priorities.get(Math.min(...priorities.keys()));
      let removeVoice: () => void = () => {};
      if (voiceFirst) removeVoice = register(0, "voice");
      plugin.apply({
        effect: () => {},
        slots: {
          inject: (name: string, install: () => unknown) => {
            if (name === activity) install();
          },
          register: ({ priority = 0 }: { priority?: number }) => register(priority, "pause"),
        },
      });
      if (!voiceFirst) {
        expect(selected()).toBe("pause");
        removeVoice = register(0, "voice");
      }
      expect(selected()).toBe("voice");
      removeVoice();
      expect(selected()).toBe("pause");
    },
  );
});

const toolsSource = readFileSync(
  new URL("../packages/session-move-tools/lib/client.js", import.meta.url),
  "utf8",
);

describe("session-move-tools client artifact", () => {
  it("registers its module id and the session-move-tools row setting", () => {
    const registrations = load(toolsSource);
    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.id).toBe("@dynastxu/dsh-session-move-tools");
    const required: string[] = [];
    const plugin = registrations[0]?.factory((specifier) => {
      required.push(specifier);
      const module = platform[specifier];
      if (module === undefined) throw new Error(`unexpected platform module: ${specifier}`);
      return module;
    }) as PluginLike;
    expect(typeof plugin.apply).toBe("function");
    expect([...required]).toEqual(["react"]);
    const slots = new Map<string, { spec: Record<string, unknown>; component: unknown }>();
    plugin.apply({
      slots: {
        inject: (_name: string, factory: () => unknown) => factory(),
        register: (spec: Record<string, unknown>, component: unknown) => {
          slots.set(String(spec.key), { spec, component });
          return () => {};
        },
      },
    });
    const entry = slots.get("@dynastxu/dsh-session-control#session-move-tools");
    expect(entry?.spec.name).toBe("plugins.row.config");
    expect(typeof entry?.component).toBe("function");
  });
});
