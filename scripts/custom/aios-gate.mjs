#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";

const script = join(dirname(fileURLToPath(import.meta.url)), "../../custom/pi-package/bin/aios-gate.mjs");
const child = spawn(process.execPath, [script, ...process.argv.slice(2)], { stdio: "inherit" });
child.on("close", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
