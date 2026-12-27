/** Path and permission helpers for moving a session workspace. */
import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export type SandboxMode = "read-only" | "workspace-write" | "danger-full-access";

const SANDBOX_MODES: readonly SandboxMode[] = [
  "read-only",
  "workspace-write",
  "danger-full-access",
];
const SANDBOX_RANK: Record<SandboxMode, number> = {
  "read-only": 0,
  "workspace-write": 1,
  "danger-full-access": 2,
};

/** Narrow an unknown value to a DSH sandbox mode. */
export function isSandboxMode(value: unknown): value is SandboxMode {
  return typeof value === "string" && SANDBOX_MODES.includes(value as SandboxMode);
}

/** Whether the current mode grants at least the required mode. */
export function modeSatisfies(current: SandboxMode, required: SandboxMode): boolean {
  return SANDBOX_RANK[current] >= SANDBOX_RANK[required];
}

/** Workspace-internal moves need workspace-write; moves outside need full access. */
export function requiredModeFor(insideWorkspace: boolean): SandboxMode {
  return insideWorkspace ? "workspace-write" : "danger-full-access";
}

function comparable(path: string): string {
  const resolved = resolve(path);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** Whether two canonical paths name the same location. */
export function samePath(left: string, right: string): boolean {
  return comparable(left) === comparable(right);
}

/** Whether target is strictly inside root (not equal to it). */
export function isStrictSubfolder(root: string, target: string): boolean {
  const rel = relative(comparable(root), comparable(target));
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Resolve a path through symlinks. When the path itself does not exist yet,
 * resolve its nearest existing ancestor and append the remaining components.
 */
export async function canonicalizePath(input: string): Promise<string> {
  const absolute = resolve(input);
  try {
    return await realpath(absolute);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") return absolute;
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(await canonicalizePath(parent), basename(absolute));
  }
}
