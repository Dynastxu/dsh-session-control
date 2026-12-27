/**
 * Bundle layout: the package-root `@dynastxu/dsh-session-control` is only a
 * bundle. Its three component rows are carried in the tarball through
 * `bundledDependencies`: `@dynastxu/dsh-session-pause` and
 * `@dynastxu/dsh-session-move-tools` (local workspace packages) plus the
 * `dsh-session-relocate` upstream package.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as pauseHost from "../packages/session-pause/src/index";

const root = join(__dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const json = (path: string): Record<string, any> => JSON.parse(read(path)) as Record<string, any>;

describe("bundle component layout", () => {
  it("is a bundle-only root with session-pause, session-move, and session-move-tools rows", () => {
    const manifest = json("package.json");
    expect(manifest.name).toBe("@dynastxu/dsh-session-control");
    expect(manifest.dsh.bundle.patch).toBe("./cordis.patch.yml");
    expect(manifest.dsh.client).toBeUndefined();
    expect(manifest.exports["./client"]).toBeUndefined();
    expect(existsSync(join(root, "vite.client.config.ts"))).toBe(false);
    const patch = read("cordis.patch.yml");
    expect([...patch.matchAll(/^\s*- id:\s*(\S+)/gmu)].map((match) => match[1])).toEqual([
      "session-pause",
      "session-move",
      "session-move-tools",
    ]);
    expect([...patch.matchAll(/^\s+name:\s*"?([^"\s]+)"?/gmu)].map((match) => match[1])).toEqual([
      "@dynastxu/dsh-session-pause",
      "dsh-session-relocate",
      "@dynastxu/dsh-session-move-tools",
    ]);
    expect(patch).toContain("bridgePrefix: /api/dsh-session-relocate");
    expect(patch).toMatch(
      /- id: session-move-tools\n\s+name: "@dynastxu\/dsh-session-move-tools"\n\s+disabled: true/u,
    );
  });

  it("bundles both component packages without publishing them separately", () => {
    const manifest = json("package.json");
    expect(manifest.dependencies["@dynastxu/dsh-session-pause"]).toBe("workspace:*");
    expect(manifest.dependencies["@dynastxu/dsh-session-move-tools"]).toBe("workspace:*");
    const relocateRange = manifest.dependencies["dsh-session-relocate"] as string;
    expect(relocateRange).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(manifest.bundledDependencies).toEqual([
      "@dynastxu/dsh-session-move-tools",
      "@dynastxu/dsh-session-pause",
      "dsh-session-relocate",
    ]);
    expect(manifest.files).toContain("lib");
    const pause = json("node_modules/@dynastxu/dsh-session-pause/package.json");
    expect(pause.name).toBe("@dynastxu/dsh-session-pause");
    expect(pause.version).toBe("0.2.3");
    expect(existsSync(join(root, "packages/session-pause/lib/index.js"))).toBe(true);
    expect(existsSync(join(root, "packages/session-pause/lib/client.js"))).toBe(true);
    const upstream = json("node_modules/dsh-session-relocate/package.json");
    expect(upstream.name).toBe("dsh-session-relocate");
    expect(upstream.version).toMatch(/^\d+\.\d+\.\d+/u);
    expect(upstream.dsh.client.platform).toBe("web");
    expect(existsSync(join(root, "node_modules/dsh-session-relocate/lib/client.js"))).toBe(true);
    const relocateClient = read("node_modules/dsh-session-relocate/lib/client.js");
    expect(relocateClient).toContain("@dynastxu/dsh-session-control#session-move");
    expect(relocateClient).not.toContain("plugins.bundle.config");
    expect(relocateClient).toContain("plugins.row.config");
    expect(relocateClient).not.toContain("dsh-session-relocate#session-relocate");
    expect(manifest.scripts.prepack).toBe("node scripts/patch-relocate-client.mjs");
    expect(existsSync(join(root, "node_modules/dsh-session-relocate/src/plugin.js"))).toBe(true);
  });

  it("gives the pause component its own metadata, icon, and independent entries", () => {
    const manifest = json("packages/session-pause/package.json");
    expect(manifest.name).toBe("@dynastxu/dsh-session-pause");
    expect(manifest.dsh.client.platform).toBe("web");
    expect(manifest.exports["."]).toBe("./lib/index.js");
    expect(manifest.exports["./client"]).toBe("./lib/client.js");
    expect(json("packages/session-pause/locale/zh.json").meta.title).toBe("安全暂停与对话监控");
    expect(json("packages/session-pause/locale/en.json").meta.title).toBe(
      "Pause and conversation monitor",
    );
    const icon = join(root, "packages/session-pause/icon.svg");
    expect(existsSync(icon)).toBe(true);
    expect(read("packages/session-pause/icon.svg").trimStart().startsWith("<svg")).toBe(true);
    expect(statSync(icon).size).toBeLessThan(256 * 1024);
    expect(pauseHost.name).toBe("session-pause");
    expect(pauseHost.inject).toEqual(["agents", "commands"]);
    expect(typeof pauseHost.apply).toBe("function");
  });

  it("ships session-move-tools as a disabled-by-default bundled package", async () => {
    const manifest = json("packages/session-move-tools/package.json");
    expect(manifest.name).toBe("@dynastxu/dsh-session-move-tools");
    expect(manifest.dsh.client.platform).toBe("web");
    expect(manifest.exports["."]).toBe("./lib/index.js");
    expect(manifest.exports["./client"]).toBe("./lib/client.js");
    expect(json("packages/session-move-tools/locale/zh.json").meta.title).toBe("会话搬移工具");
    expect(json("packages/session-move-tools/locale/en.json").meta.title).toBe(
      "Session move tools",
    );
    expect(existsSync(join(root, "packages/session-move-tools/icon.svg"))).toBe(true);
    expect(existsSync(join(root, "packages/session-move-tools/lib/index.js"))).toBe(true);
    expect(existsSync(join(root, "packages/session-move-tools/lib/client.js"))).toBe(true);
    const installed = json("node_modules/@dynastxu/dsh-session-move-tools/package.json");
    expect(installed.name).toBe("@dynastxu/dsh-session-move-tools");
    const host = await import("../packages/session-move-tools/src/index");
    expect(host.name).toBe("session-move-tools");
    expect(host.inject).toEqual(["tools", "workspaceRegistry", "sessionPersistence"]);
    expect(host.MOVE_WORKSPACE_TOOL_NAME).toBe("move_session_workspace");
  });

  it("keeps the bundle-root description an umbrella and carries upstream notices", () => {
    const zhRoot = json("locale/zh.json").meta as Record<string, string>;
    const enRoot = json("locale/en.json").meta as Record<string, string>;
    expect(zhRoot.title).toBe("会话控制组件集");
    expect(zhRoot.description).not.toContain("安全暂停");
    expect(zhRoot.description).not.toContain("跨工作区");
    expect(enRoot.description).not.toContain("Safe");
    expect(existsSync(join(root, "docs"))).toBe(false);
    expect(read("THIRD_PARTY_NOTICES.md")).toContain("DDDMUC/dsh-session-relocate");
    expect(read("THIRD_PARTY_NOTICES.md")).toContain("MIT License");
  });
});
