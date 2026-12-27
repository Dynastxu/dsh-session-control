/**
 * Adapt the bundled upstream `dsh-session-relocate` client to this bundle.
 *
 * 1. Its row settings are registered under its former standalone package/row
 *    key; inside `@dynastxu/dsh-session-control` the row key is
 *    `@dynastxu/dsh-session-control#session-move`.
 * 2. Its bundle-level settings registration targets the whole bundle, which
 *    would collide with settings from other components of this bundle. That
 *    registration is removed; the component keeps its own row-level settings.
 *
 * Everything else stays upstream code. The script is idempotent and fails
 * loudly if a future upstream release changes these blocks.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const clientPath = join(root, "node_modules", "dsh-session-relocate", "lib", "client.js");
const ROW_KEY = "@dynastxu/dsh-session-control#session-move";
const oldRowKeys =
  "var keys = ['dsh-session-relocate#session-relocate', 'dsh-session-relocate#dsh-session-relocate'];";
const newRowKeys = `var keys = ['${ROW_KEY}'];`;
const bundleSlot = "plugins.bundle.config";
const bundleBlockPattern =
  /\n\s*disposers\.push\(ctx\.slots\.inject\('plugins\.bundle\.config', function \(\) \{[\s\S]*?\n\s*\}\)\);/u;

if (!existsSync(clientPath)) {
  console.error(`[patch-relocate-client] missing ${clientPath}; run pnpm install first`);
  process.exit(1);
}

let source = readFileSync(clientPath, "utf8");
if (source.includes(newRowKeys) && !source.includes(bundleSlot)) {
  console.log("[patch-relocate-client] bundled dsh-session-relocate client already adapted");
  process.exit(0);
}
if (!source.includes(newRowKeys)) {
  if (!source.includes(oldRowKeys)) {
    console.error(
      "[patch-relocate-client] upstream dsh-session-relocate client changed its row settings keys; update scripts/patch-relocate-client.mjs",
    );
    process.exit(1);
  }
  source = source.replace(oldRowKeys, newRowKeys);
}
if (source.includes(bundleSlot)) {
  source = source.replace(bundleBlockPattern, "");
  if (source.includes(bundleSlot)) {
    console.error(
      "[patch-relocate-client] upstream dsh-session-relocate client changed its bundle settings registration; update scripts/patch-relocate-client.mjs",
    );
    process.exit(1);
  }
}
if (!source.includes(newRowKeys)) {
  console.error("[patch-relocate-client] row settings adaptation failed");
  process.exit(1);
}
// Replace the file rather than writing through a possible hardlink into the pnpm store.
const temporary = `${clientPath}.session-control.tmp`;
writeFileSync(temporary, source, "utf8");
renameSync(temporary, clientPath);
rmSync(temporary, { force: true });
console.log(
  `[patch-relocate-client] adapted settings to row ${ROW_KEY} (bundle-level duplicate omitted)`,
);
