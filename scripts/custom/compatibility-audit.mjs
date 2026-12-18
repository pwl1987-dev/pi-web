#!/usr/bin/env node

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

const root = new URL("../..", import.meta.url).pathname;
const json = process.argv.includes("--json");

async function command(name, args, options = {}) {
	try {
		const { input, ...spawnOptions } = options;
		return await new Promise((resolve, reject) => {
			const child = spawn(name, args, {
				cwd: root,
				stdio: ["pipe", "pipe", "pipe"],
				...spawnOptions,
			});
			let stdout = "";
			let stderr = "";
			const timer = setTimeout(() => child.kill("SIGTERM"), 8_000);
			child.stdout.on("data", (chunk) => { stdout += chunk; });
			child.stderr.on("data", (chunk) => { stderr += chunk; });
			child.on("error", reject);
			child.on("close", (code, signal) => {
				clearTimeout(timer);
				resolve({ available: true, code, signal, stdout, stderr });
			});
			if (input) child.stdin.write(input);
			child.stdin.end();
		});
	} catch (error) {
		return { available: false, error: error instanceof Error ? error.message : String(error) };
	}
}

function responseLine(stdout, id) {
	return stdout.split(/\r?\n/).map((line) => {
		try { return JSON.parse(line); } catch { return null; }
	}).find((record) => record?.type === "response" && record.id === id) ?? null;
}

const packageJson = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const pi = await command(process.env.PI_BIN ?? "pi", ["--mode", "rpc", "--no-session", "--offline", "--no-tools"], {
		input: '{"id":"compatibility-audit","type":"get_state"}\n',
	});
const codex = await command(process.env.CODEX_BIN ?? "codex", ["exec", "review", "--help"]);

const report = {
		repository: root,
		packageVersion: packageJson.version,
		pi: {
			entrypoint: pi.available ? "available" : "missing",
			rpcGetState: responseLine(pi.stdout ?? "", "compatibility-audit"),
			stderr: (pi.stderr ?? "").trim().split(/\r?\n/).slice(0, 5),
		},
		codex: {
			entrypoint: codex.available ? "available" : "missing",
			reviewHelp: codex.code === 0,
		},
		desktopAgents: {
			minimaxCode: "manual desktop adapter required",
			zcode: "manual desktop adapter required",
		},
		protocol: "custom/orchestration/README.md",
};

if (json) {
	console.log(JSON.stringify(report, null, 2));
} else {
	console.log(`repository: ${report.repository}`);
	console.log(`pi: ${report.pi.entrypoint}; rpc get_state: ${report.pi.rpcGetState ? "PASS" : "FAIL"}`);
	console.log(`codex: ${report.codex.entrypoint}; review help: ${report.codex.reviewHelp ? "PASS" : "FAIL"}`);
	console.log("MCode/ZCode: manual desktop adapter required");
	console.log(`protocol: ${report.protocol}`);
}

if (!report.pi.rpcGetState || !report.codex.reviewHelp) process.exitCode = 1;
