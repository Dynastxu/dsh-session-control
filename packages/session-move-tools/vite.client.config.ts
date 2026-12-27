import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Browser half: one standalone ES file registering the module-loader factory. */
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
