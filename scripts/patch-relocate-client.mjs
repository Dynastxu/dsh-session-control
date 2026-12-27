/**
 * Adapt the bundled upstream `dsh-session-relocate` client to this bundle.
 *
 * Upstream registers its Plugins-page settings under its own standalone
 * package/row keys. Inside `@dynastxu/dsh-session-control` the bundle key is
 * `@dynastxu/dsh-session-control` and the relocation row id is `session-move`,
 * so only those two settings-slot key strings in the already-built upstream
 * client bundle are rewritten. Everything else stays upstream code.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const clientPath = join(root, "node_modules", "dsh-session-relocate", "lib", "client.js");
const BUNDLE = "@dynastxu/dsh-session-control";
const ROW_KEY = `${BUNDLE}#session-move`;
const oldRowKeys =
  "var keys = ['dsh-session-relocate#session-relocate', 'dsh-session-relocate#dsh-session-relocate'];";
const newRowKeys = `var keys = ['${ROW_KEY}'];`;
const oldBundleKey = "key: 'dsh-session-relocate', id: 'session-relocate-children-bundle'";
const newBundleKey = `key: '${BUNDLE}', id: 'session-relocate-children-bundle'`;

if (!existsSync(clientPath)) {
  console.error(`[patch-relocate-client] missing ${clientPath}; run pnpm install first`);
  process.exit(1);
}

const source = readFileSync(clientPath, "utf8");
if (source.includes(newRowKeys) && source.includes(newBundleKey)) {
  console.log("[patch-relocate-client] bundled dsh-session-relocate client already adapted");
  process.exit(0);
}
if (!source.includes(oldRowKeys) || !source.includes(oldBundleKey)) {
  console.error(
    "[patch-relocate-client] upstream dsh-session-relocate client changed its settings slot keys; update scripts/patch-relocate-client.mjs",
  );
  process.exit(1);
}
const patched = source.replace(oldRowKeys, newRowKeys).replace(oldBundleKey, newBundleKey);
// Replace the file rather than writing through a possible hardlink into the pnpm store.
const temporary = `${clientPath}.session-control.tmp`;
writeFileSync(temporary, patched, "utf8");
renameSync(temporary, clientPath);
// Keep a stale temp file from surviving an interrupted previous run.
rmSync(temporary, { force: true });
console.log(`[patch-relocate-client] adapted settings keys for ${ROW_KEY} and ${BUNDLE}`);
