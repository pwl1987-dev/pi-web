#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import process from "node:process";

const VERSION = 1;
const MAX_CAPTURE = 20_000;
const DEFAULT_TIMEOUT_MS = 900_000;
const REVIEW_STAGES = new Set(["bughunter", "security-review", "advisor", "code-review"]);
const STAGES = new Set(["preflight", "test", "lint", "diff", "review-input", "all", ...REVIEW_STAGES]);

function parseArgs(argv) {
	const options = { stage: "all", repo: process.cwd(), config: null, evidence: null, json: false, full: false };
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === "--stage") options.stage = argv[++index];
		else if (arg === "--repo") options.repo = argv[++index];
		else if (arg === "--config") options.config = argv[++index];
		else if (arg === "--evidence") options.evidence = argv[++index];
		else if (arg === "--json") options.json = true;
		else if (arg === "--full") options.full = true;
		else if (arg === "--help" || arg === "-h") options.help = true;
		else throw new Error(`unknown argument: ${arg}`);
	}
	if (!STAGES.has(options.stage)) throw new Error(`stage must be one of ${[...STAGES].join(", ")}`);
	return options;
}

function usage() {
	return [
		"Usage: aios-gate [--repo PATH] [--config PATH] [--evidence PATH] [--stage STAGE] [--full] [--json]",
		"Stages: preflight, test, lint, diff, review-input, bughunter, security-review, advisor, code-review, all",
		"The gate never commits, pushes, creates a PR, or executes a shell string.",
	].join("\n");
}

function git(repo, args, allowFailure = false) {
	try {
		return execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch (error) {
		if (allowFailure) return String(error.stdout ?? "").trimEnd();
		const detail = String(error.stderr ?? error.stdout ?? error.message ?? error).trim();
		throw new Error(`git ${args.join(" ")} failed: ${detail}`);
	}
}

function trim(value) {
	const text = String(value ?? "");
	return text.length <= MAX_CAPTURE ? text : `${text.slice(0, MAX_CAPTURE)}\n... [truncated]`;
}

function redact(value) {
	return trim(value)
		.replace(/(authorization|token|password|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
		.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
}

function safeEnv(config) {
	const names = new Set([
		"PATH", "HOME", "LANG", "LC_ALL", "CI", "GOPATH", "GOMODCACHE", "GOCACHE",
		"NPM_CONFIG_CACHE", "npm_config_cache", ...(config.envAllowlist ?? []),
	]);
	return Object.fromEntries([...names].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]));
}

function runCommand(cwd, argv, timeoutMs, env) {
	return new Promise((resolveResult) => {
		const startedAt = new Date().toISOString();
		const started = Date.now();
		const child = spawn(argv[0], argv.slice(1), { cwd, env, shell: false });
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const append = (current, chunk) => `${current}${chunk}`.slice(-MAX_CAPTURE * 2);
		child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk.toString()); });
		child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk.toString()); });
		const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutMs);
		child.on("error", (error) => {
			clearTimeout(timer);
			resolveResult({ argv, cwd, startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - started, exitCode: null, timedOut, stdout: redact(stdout), stderr: redact(`${stderr}\n${error.message}`) });
		});
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			resolveResult({ argv, cwd, startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - started, exitCode: code, signal, timedOut, stdout: redact(stdout), stderr: redact(stderr) });
		});
	});
}

async function loadConfig(repo, explicitPath) {
	const candidates = explicitPath ? [resolve(repo, explicitPath)] : [
		join(repo, ".aios", "gate.json"),
		join(repo, "aios-gate.json"),
	];
	const path = candidates.find((candidate) => existsSync(candidate));
	if (!path) return { version: VERSION, name: "missing", scope: [], checks: [], configFound: false };
	const config = JSON.parse(await readFile(path, "utf8"));
	if (config.version !== VERSION) throw new Error(`unsupported gate config version: ${config.version}`);
	return { ...config, configFound: true, configPath: path };
}

function changedFiles(repo) {
	const tracked = git(repo, ["diff", "--name-only", "HEAD"], true).split(/\r?\n/).filter(Boolean);
	const untracked = git(repo, ["ls-files", "--others", "--exclude-standard"], true).split(/\r?\n/).filter(Boolean);
	return [...new Set([...tracked, ...untracked])].sort();
}

function inScope(file, scope) {
	if (!scope?.length) return true;
	return scope.some((pattern) => pattern === file || (pattern.endsWith("/**") && file.startsWith(pattern.slice(0, -3))));
}

async function sha256File(repo, file) {
	const absolute = join(repo, file);
	const info = lstatSync(absolute);
	if (info.isSymbolicLink()) return createHash("sha256").update(`symlink:${readlinkSync(absolute)}`).digest("hex");
	return createHash("sha256").update(await readFile(absolute)).digest("hex");
}

async function treeSnapshot(repo, files) {
	const entries = [];
	for (const file of files) {
		const absolute = resolve(repo, file);
		if (!absolute.startsWith(resolve(repo) + sep) || !existsSync(absolute)) continue;
		entries.push({ path: file, sha256: await sha256File(repo, file) });
	}
	const canonical = JSON.stringify(entries);
	return { files: entries, sha256: createHash("sha256").update(canonical).digest("hex") };
}

async function writeJson(path, value) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function preflight(repo, config, evidence) {
	const repository = git(repo, ["rev-parse", "--show-toplevel"]).trim();
	const head = git(repo, ["rev-parse", "HEAD"]).trim();
	const branch = git(repo, ["branch", "--show-current"]).trim();
	const files = changedFiles(repo);
	const outOfScope = files.filter((file) => !inScope(file, config.scope));
	const snapshot = await treeSnapshot(repo, files);
	const result = {
		version: VERSION,
		checkedAt: new Date().toISOString(),
		repository,
		repo,
		head,
		branch,
		status: git(repo, ["status", "--short"], true),
		changedFiles: files,
		outOfScope,
		treeSha256: snapshot.sha256,
		configFound: config.configFound === true,
		pass: config.configFound === true && outOfScope.length === 0,
		reason: config.configFound === true ? (outOfScope.length ? "out_of_scope_change" : null) : "missing_gate_config",
	};
	await writeJson(join(evidence, "preflight.json"), result);
	return result;
}

async function runChecks(repo, config, evidence, stage, full) {
	await mkdir(join(evidence, "steps"), { recursive: true });
	const checks = (config.checks ?? []).filter((check) => {
		if (stage === "test") return check.stage === "test" || check.stage === undefined;
		if (stage === "lint") return check.stage === "lint";
		return full || check.required !== false;
	});
	const results = [];
	for (const check of checks) {
		if (!Array.isArray(check.argv) || check.argv.length === 0 || check.argv.some((part) => typeof part !== "string")) {
			results.push({ id: check.id, required: check.required !== false, exitCode: null, error: "argv must be a non-empty string array" });
			continue;
		}
		const cwd = resolve(repo, check.cwd ?? ".");
		if (!cwd.startsWith(resolve(repo) + sep) && cwd !== resolve(repo)) {
			results.push({ id: check.id, required: check.required !== false, exitCode: null, error: "check cwd escapes repository" });
			continue;
		}
		const result = await runCommand(cwd, check.argv, check.timeoutMs ?? DEFAULT_TIMEOUT_MS, safeEnv(config));
		const record = { id: check.id, required: check.required !== false, ...result };
		results.push(record);
		const safeId = String(check.id).replace(/[^a-zA-Z0-9._-]/g, "_");
		await writeFile(join(evidence, "steps", `${safeId}.json`), `${JSON.stringify(record, null, 2)}\n`, "utf8");
	}
	const failedRequired = results.filter((result) => result.required && result.exitCode !== 0);
	const report = { version: VERSION, stage, checkedAt: new Date().toISOString(), pass: failedRequired.length === 0, results };
	await writeJson(join(evidence, "checks.json"), report);
	return report;
}

function untrackedDiff(repo, files) {
	return files.map((file) => {
		if (git(repo, ["ls-files", "--others", "--exclude-standard"], true).split(/\r?\n/).includes(file)) {
			return git(repo, ["diff", "--no-index", "--binary", "/dev/null", join(repo, file)], true);
		}
		return "";
	}).filter(Boolean).join("\n");
}

async function writeDiff(repo, evidence, preflightResult) {
	const tracked = git(repo, ["diff", "--binary", "HEAD"], true);
	const diff = `${tracked}${tracked && !tracked.endsWith("\n") ? "\n" : ""}${untrackedDiff(repo, preflightResult.changedFiles)}`;
	await writeFile(join(evidence, "diff.patch"), diff, "utf8");
	await writeJson(join(evidence, "tree.json"), { version: VERSION, generatedAt: new Date().toISOString(), ...await treeSnapshot(repo, preflightResult.changedFiles) });
	return { path: join(evidence, "diff.patch"), bytes: Buffer.byteLength(diff) };
}

async function writeReviewInput(evidence, preflightResult, checksResult, role = "all") {
	const lines = [
		"# AIOS gate review input",
		"",
		"This file is an input package. A reviewer must re-read the worktree and fixed diff before deciding.",
		"",
		`requested pass: ${role}`,
		`repository: ${preflightResult.repository}`,
		`head: ${preflightResult.head}`,
		`branch: ${preflightResult.branch}`,
		`treeSha256: ${preflightResult.treeSha256}`,
		`checks: ${checksResult ? (checksResult.pass ? "PASS" : "FAIL") : "NOT_RUN"}`,
		"",
		"Required independent passes",
		"- bughunter: boundary errors, rollback, idempotency, concurrency, and missing tests",
		"- security-review: credentials, authorization, path and command handling, SQL, network, and data exposure",
		"- advisor: maintainability and unnecessary complexity, advisory unless it identifies a correctness issue",
		"- code-review: re-read the source, acceptance criteria, diff.patch, tree.json, and checks.json",
	].join("\n") + "\n";
	await writeFile(join(evidence, "review-input.md"), lines, "utf8");
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.help) { console.log(usage()); return; }
	const repo = resolve(options.repo);
	const config = await loadConfig(repo, options.config);
	const taskId = `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${process.pid}`;
	const evidence = resolve(options.evidence ?? join(tmpdir(), "aios-gate", taskId));
	await mkdir(evidence, { recursive: true });
	const result = { version: VERSION, taskId, stage: options.stage, repo, evidence, status: "RUNNING" };
	const preflightResult = await preflight(repo, config, evidence);
	if (!preflightResult.pass) result.status = "BLOCKED";
	let checksResult = null;
	const reviewStage = REVIEW_STAGES.has(options.stage);
	if (["test", "lint", "all"].includes(options.stage) || reviewStage) {
		if (preflightResult.pass) checksResult = await runChecks(repo, config, evidence, reviewStage ? "all" : options.stage, options.full);
		if (checksResult && !checksResult.pass) result.status = "FAIL";
	}
	if (["diff", "review-input", "all"].includes(options.stage) || reviewStage) {
		await writeDiff(repo, evidence, preflightResult);
	}
	if (["review-input", "all"].includes(options.stage) || reviewStage) {
		await writeReviewInput(evidence, preflightResult, checksResult, reviewStage ? options.stage : "all");
	}
	if (result.status === "RUNNING") result.status = checksResult?.pass === false ? "FAIL" : "PASS";
	result.preflight = preflightResult.pass ? "PASS" : "BLOCKED";
	result.checks = checksResult ? (checksResult.pass ? "PASS" : "FAIL") : "NOT_RUN";
	await writeJson(join(evidence, "summary.json"), result);
	if (options.json) console.log(JSON.stringify(result, null, 2));
	else console.log(`AIOS gate ${result.status}\nevidence: ${evidence}`);
	if (result.status === "FAIL" || result.status === "BLOCKED") process.exitCode = 1;
}

main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 2; });
