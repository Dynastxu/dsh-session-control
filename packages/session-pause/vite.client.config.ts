import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/**
 * Browser half: one standalone ES file that registers the shell's module
 * loader. React and platform primitives come from the factory's require; the
 * whole artifact is wrapped so no helper leaks into shared classic scripts.
 */
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  oxc: {
    jsx: { runtime: "classic" },
  },
  build: {
    target: "es2022",
    outDir: "lib",
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: "src/client/index.tsx",
      formats: ["es"],
      fileName: () => "client.js",
    },
    rollupOptions: {
      output: {
        intro: "(function () {",
        outro: "})();",
      },
    },
  },
});
