#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./run.js";

const staticDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");

const code = await runCli(process.argv.slice(2), {
  fs: { exists: (p) => existsSync(p), readText: (p) => readFileSync(p, "utf8") },
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  staticDir,
  onReady: (stop) => {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  },
});
process.exit(code);
