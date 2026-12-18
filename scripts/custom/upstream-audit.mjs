#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const root = new URL("../..", import.meta.url).pathname;
const json = process.argv.includes("--json");
const fetchUpstream = process.argv.includes("--fetch");
const manifest = JSON.parse(await readFile(new URL("../../custom/manifests/upstream-baseline.json", import.meta.url), "utf8"));

function git(args, options = {}) {
	return execFileSync("git", args, { cwd: root, encoding: "utf8", ...options }).trim();
}

const remoteSha = git(["ls-remote", manifest.upstream, `refs/heads/${manifest.branch}`]).split(/\s+/)[0] || null;
if (fetchUpstream) git(["fetch", "--no-tags", "--quiet", manifest.upstream, manifest.branch]);

let localRefSha = null;
try {
	localRefSha = git(["rev-parse", `refs/remotes/upstream/${manifest.branch}`]);
} catch {
	localRefSha = null;
}

let changedPaths = [];
if (localRefSha) {
	changedPaths = git(["diff", "--name-only", `${manifest.baselineCommit}..${localRefSha}`]).split(/\r?\n/).filter(Boolean);
}
const protectedPrefixes = ["custom/", "scripts/custom/"];
const protectedChanges = changedPaths.filter((path) => protectedPrefixes.some((prefix) => path.startsWith(prefix)));
const report = {
	remote: manifest.upstream,
	branch: manifest.branch,
	baselineCommit: manifest.baselineCommit,
	remoteSha,
	localRefSha,
	localRefFresh: remoteSha !== null && remoteSha === localRefSha,
	changedPaths,
	protectedChanges,
	protectedPrefixes,
	policy: "upstream source changes are reviewed separately; custom/ and scripts/custom/ remain local-owned",
};

if (json) {
	console.log(JSON.stringify(report, null, 2));
} else {
	console.log(`upstream: ${report.remote}`);
	console.log(`remote ${report.branch}: ${report.remoteSha ?? "unavailable"}`);
	console.log(`local tracking ref: ${report.localRefSha ?? "missing"}`);
	console.log(`tracking ref fresh: ${report.localRefFresh ? "YES" : "NO"}`);
	console.log(`upstream paths since baseline: ${changedPaths.length}`);
	console.log(`protected-path conflicts: ${protectedChanges.length}`);
}

if (!remoteSha || !localRefSha || !report.localRefFresh || protectedChanges.length > 0) process.exitCode = 1;
