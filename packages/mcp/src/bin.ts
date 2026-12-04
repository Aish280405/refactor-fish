#!/usr/bin/env node
import { startServer } from "./server.js";

startServer().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
