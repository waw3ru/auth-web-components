import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

/**
 * Builds `packages/auth-ui` into two self-contained bundles:
 *
 *   dist/auth-ui.js       ES module   → <script type="module">
 *   dist/auth-ui.umd.cjs  UMD         → <script src> / require()
 *
 * Lit and the selected Lucide icons are inlined, so the output is a single
 * framework-agnostic file with no runtime dependencies.
 */
export default defineConfig({
  build: {
    target: "es2022",
    sourcemap: true,
    minify: "esbuild",
    lib: {
      entry: fileURLToPath(new URL("./src/index.ts", import.meta.url)),
      name: "AuthUI",
      formats: ["es", "umd"],
      fileName: (format) =>
        format === "es" ? "auth-ui.js" : "auth-ui.umd.cjs",
    },
    rollupOptions: {
      output: {
        // One file per format — no code-splitting for a drop-in bundle.
        inlineDynamicImports: true,
      },
    },
  },
});
