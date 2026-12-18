#!/usr/bin/env node

import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";

const root = resolve(new URL("../..", import.meta.url).pathname);
const packageDir = join(root, "custom", "pi-package");
const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const project = args.has("--project");

if (![...args].every((arg) => ["--check", "--apply", "--project"].includes(arg)) || (project && !apply)) {
	console.error("usage: node scripts/custom/install.mjs [--check] [--apply [--project]]");
	process.exit(2);
}

const packageJson = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
const extension = join(packageDir, packageJson.pi.extensions[0]);
await access(extension);

console.log(`package: ${packageJson.name}@${packageJson.version}`);
console.log(`extension: ${extension}`);
console.log(`scope: ${project ? "project" : "global"}`);

if (!apply) {
	console.log("check: PASS (no runtime files changed)");
	process.exit(0);
}

const pi = process.env.PI_BIN ?? "pi";
const piArgs = ["install", packageDir];
if (project) piArgs.push("--local");
console.log(`running: ${pi} ${piArgs.join(" ")}`);
const child = spawn(pi, piArgs, { cwd: root, stdio: "inherit" });
child.on("exit", (code, signal) => {
	if (signal) process.exit(1);
	process.exit(code ?? 1);
});
