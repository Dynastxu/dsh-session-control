import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Host half: one ESM entry for Node. */
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  build: {
    target: "node22",
    outDir: "lib",
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "index.js",
    },
    rollupOptions: {
      external: [/^node:/u, "dsh-session-relocate"],
    },
  },
});
