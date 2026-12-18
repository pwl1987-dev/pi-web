#!/usr/bin/env node

import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = new URL("../..", import.meta.url).pathname;
const taskId = `pilot-${Date.now()}`;
const sandbox = await mkdtemp(join(tmpdir(), "pi-web-orchestration-"));
const repository = join(sandbox, "repository");
const worktree = join(sandbox, "worktree");
const evidence = join(sandbox, "evidence");

await mkdir(repository);
await mkdir(evidence);

function git(cwd, args) {
	return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function hashFile(path, content) {
	return { path, sha256: createHash("sha256").update(content).digest("hex") };
}

execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repository });
git(repository, ["config", "user.name", "Pi Web Pilot"]);
git(repository, ["config", "user.email", "pilot@example.invalid"]);
await writeFile(join(repository, "README.md"), "# Pilot repository\n", "utf8");
git(repository, ["add", "README.md"]);
git(repository, ["commit", "-qm", "baseline"]);
const baseRef = git(repository, ["rev-parse", "HEAD"]);
git(repository, ["worktree", "add", "-qb", "pilot/task", worktree, baseRef]);

const task = {
	taskId,
	repository,
	worktree,
	baseRef,
	executor: "fixture",
	objective: "Append one pilot marker to README.md",
	scope: ["README.md"],
	acceptance: ["README.md contains the pilot marker", "no file outside scope changed"],
	checks: ["git diff --check"],
	reviewRounds: 1,
};
await writeFile(join(evidence, "task.json"), `${JSON.stringify(task, null, 2)}\n`, "utf8");

// Deterministic fixture executor. It exercises the handoff contract without a model call.
await writeFile(join(worktree, "README.md"), "# Pilot repository\n\nPilot marker: accepted\n", "utf8");
const diff = git(worktree, ["diff", "--binary", baseRef]);
await writeFile(join(evidence, "diff.patch"), `${diff}\n`, "utf8");

const checkStarted = new Date().toISOString();
let checkExitCode = 0;
let checkOutput = "";
try {
	checkOutput = git(worktree, ["diff", "--check", baseRef]);
} catch (error) {
	checkExitCode = error.status ?? 1;
	checkOutput = String(error.stdout ?? error.stderr ?? error);
}
await writeFile(join(evidence, "checks.json"), `${JSON.stringify({
	command: `git diff --check ${baseRef}`,
	startedAt: checkStarted,
	finishedAt: new Date().toISOString(),
	exitCode: checkExitCode,
	output: checkOutput,
}, null, 2)}\n`, "utf8");

const changedFiles = git(worktree, ["diff", "--name-only", baseRef]).split(/\r?\n/).filter(Boolean);
const treeEntries = [];
for (const file of changedFiles) {
	const content = await readFile(join(worktree, file));
	treeEntries.push(hashFile(file, content));
}
await writeFile(join(evidence, "tree.json"), `${JSON.stringify({
	baseRef,
	status: git(worktree, ["status", "--short"]),
	changedFiles: treeEntries,
}, null, 2)}\n`, "utf8");

const scopePass = changedFiles.length === 1 && changedFiles[0] === "README.md";
const acceptancePass = (await readFile(join(worktree, "README.md"), "utf8")).includes("Pilot marker: accepted");
const accepted = checkExitCode === 0 && scopePass && acceptancePass;
await writeFile(join(evidence, "report.md"), [
	"# Fixture executor report",
	"",
	"This report is deterministic fixture evidence; it is not an agent self-acceptance decision.",
	"",
	`- task: ${taskId}`,
	`- executor: fixture`,
	`- changed files: ${changedFiles.join(", ") || "none"}`,
	`- check exit: ${checkExitCode}`,
].join("\n") + "\n", "utf8");
await writeFile(join(evidence, "review.md"), [
	"# Local reviewer result",
	"",
	`decision: ${accepted ? "ACCEPTED" : "REWORK"}`,
	"reviewer: deterministic-fixture-reviewer",
	"",
	`scope: ${scopePass ? "PASS" : "FAIL"}`,
	`acceptance: ${acceptancePass ? "PASS" : "FAIL"}`,
	`checks: ${checkExitCode === 0 ? "PASS" : "FAIL"}`,
	"",
	"No commit, push, merge, or model call was performed.",
].join("\n") + "\n", "utf8");

console.log(JSON.stringify({ taskId, sandbox, evidence, decision: accepted ? "ACCEPTED" : "REWORK" }, null, 2));
if (!accepted) process.exitCode = 1;
