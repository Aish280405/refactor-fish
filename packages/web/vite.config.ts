import { defineConfig } from "vite";

// Live Web UI bundle served by the CLI from packages/web/dist (index.html + assets).
// `emptyOutDir: false` keeps the tsc declaration output that shares this directory.
export default defineConfig({
  base: "./",
  build: { outDir: "dist", emptyOutDir: false },
  server: {
    proxy: { "/api": "http://127.0.0.1:4173", "/ws": { target: "ws://127.0.0.1:4173", ws: true } },
  },
});
