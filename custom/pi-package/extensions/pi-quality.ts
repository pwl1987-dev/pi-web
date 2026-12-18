import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const MAX_OUTPUT = 4000;

function trimOutput(value: string): string {
	const text = value.trim();
	return text.length <= MAX_OUTPUT ? text : `${text.slice(0, MAX_OUTPUT)}\n... [truncated]`;
}

async function run(pi: ExtensionAPI, cwd: string, command: string, args: string[]) {
	try {
		const result = await pi.exec(command, args, { cwd, timeout: 10_000 });
		return {
			exitCode: result.code,
			output: trimOutput([result.stdout, result.stderr].filter(Boolean).join("\n")),
		};
	} catch (error) {
		return { exitCode: null, output: `command failed: ${error instanceof Error ? error.message : String(error)}` };
	}
}

async function snapshot(pi: ExtensionAPI, cwd: string) {
	const root = await run(pi, cwd, "git", ["rev-parse", "--show-toplevel"]);
	if (root.exitCode !== 0 || !root.output) {
		return { cwd, repository: null, status: "not a Git worktree" };
	}

	const head = await run(pi, cwd, "git", ["rev-parse", "--verify", "HEAD"]);
	const diffPrefix = head.exitCode === 0 ? ["diff", "HEAD"] : ["diff"];
	const [status, diffStat, diffCheck, scripts] = await Promise.all([
		run(pi, cwd, "git", ["status", "--short"]),
		run(pi, cwd, "git", [...diffPrefix, "--stat"]),
		run(pi, cwd, "git", [...diffPrefix, "--check"]),
		run(pi, cwd, "node", [
			"-e",
			"const fs=require('fs'); const p='package.json'; if(!fs.existsSync(p)){process.stdout.write('no package.json');process.exit(0)} const j=JSON.parse(fs.readFileSync(p,'utf8')); process.stdout.write(JSON.stringify(j.scripts||{}))",
		]),
	]);

	return {
		cwd,
		repository: root.output,
		status: status.output || "clean",
		diffStat: diffStat.output || "no unstaged diff",
		diffCheck: diffCheck.exitCode === 0 ? "PASS" : `FAIL\n${diffCheck.output}`,
		packageScripts: scripts.output,
	};
}

function formatSnapshot(data: Awaited<ReturnType<typeof snapshot>>): string {
	return [
		"Pi quality snapshot (read-only)",
		`cwd: ${data.cwd}`,
		`repository: ${data.repository ?? "none"}`,
		`status:\n${data.status}`,
		...(data.diffStat ? [`diff stat:\n${data.diffStat}`] : []),
		...(data.diffCheck ? [`diff check: ${data.diffCheck}`] : []),
		`package scripts: ${data.packageScripts ?? "unknown"}`,
	].join("\n");
}

async function showSnapshot(pi: ExtensionAPI, ctx: ExtensionCommandContext | ExtensionContext) {
	const report = formatSnapshot(await snapshot(pi, ctx.cwd));
	if (ctx.hasUI) ctx.ui.notify(report, "info");
	else pi.sendMessage({ customType: "pi-quality", content: report, display: true });
}

function gateScriptPath(): string {
	return join(dirname(fileURLToPath(import.meta.url)), "../bin/aios-gate.mjs");
}

async function runGate(pi: ExtensionAPI, ctx: ExtensionCommandContext, args: string) {
	const stage = args.trim() || "all";
	const allowed = new Set(["preflight", "test", "lint", "diff", "review-input", "bughunter", "security-review", "advisor", "code-review", "all"]);
	if (!allowed.has(stage)) {
		ctx.ui.notify(`Usage: /aios ${[...allowed].join(" | ")}`, "warning");
		return;
	}
	const result = await pi.exec(process.execPath, [gateScriptPath(), "--stage", stage, "--repo", ctx.cwd, "--json"], { cwd: ctx.cwd, timeout: 900_000 });
	const output = trimOutput([result.stdout, result.stderr].filter(Boolean).join("\n"));
	ctx.ui.notify(`AIOS gate ${result.code === 0 ? "PASS" : "FAIL"}\n${output}`, result.code === 0 ? "info" : "warning");
}

export default function piQuality(pi: ExtensionAPI) {
	pi.on("before_agent_start", (event) => {
		event.systemPromptOptions.sections.quality_contract = [
			"## Quality contract",
			"- Inspect the relevant files and repository state before editing; keep the change minimal.",
			"- After edits, run the narrowest relevant deterministic checks (tests, lint, typecheck, build, or a documented manual check).",
			"- Report the exact commands and exit results. Do not claim verified, passed, or complete from static inspection alone.",
			"- If a check cannot run, label it BLOCKED and state the missing prerequisite.",
		].join("\n");
	});

	pi.registerCommand("quality", {
		description: "Show a read-only Git and project quality snapshot",
		handler: async (_args, ctx) => showSnapshot(pi, ctx),
	});

	pi.registerCommand("aios", {
		description: "Run the fixed AIOS pre-commit gate in the current worktree",
		handler: async (args, ctx) => runGate(pi, ctx, args),
	});

	pi.registerTool({
		name: "quality_snapshot",
		label: "Quality Snapshot",
		description: "Read-only Git status, diff summary, whitespace check, and package scripts for the current workspace.",
		promptSnippet: "Inspect workspace change state and available deterministic checks before claiming completion",
		promptGuidelines: [
			"Call before making a completion claim when the task changes files.",
			"Use the result to choose relevant checks; this tool does not run tests or modify files.",
		],
		parameters: Type.Object({}),
		executionMode: "sequential",
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
			const data = await snapshot(pi, ctx.cwd);
			return { content: [{ type: "text", text: formatSnapshot(data) }], details: data };
		},
	});
}
