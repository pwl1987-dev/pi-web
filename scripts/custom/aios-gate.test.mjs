import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./aios-gate.mjs", import.meta.url));

function git(cwd, args) {
	return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "pi-web-aios-gate-"));
	git(root, ["init", "-q", "-b", "main"]);
	git(root, ["config", "user.name", "gate-test"]);
	git(root, ["config", "user.email", "gate-test@example.invalid"]);
	await writeFile(join(root, "src.txt"), "baseline\n");
	git(root, ["add", "src.txt"]);
	git(root, ["commit", "-qm", "baseline"]);
	await writeFile(join(root, "src.txt"), "changed\n");
	await writeFile(join(root, "new.txt"), "untracked\n");
	const configDir = await mkdtemp(join(tmpdir(), "pi-web-aios-gate-config-"));
	const config = join(configDir, "gate.json");
	await writeFile(config, JSON.stringify({
		version: 1,
		scope: ["src.txt", "new.txt"],
		checks: [{ id: "deterministic", cwd: ".", argv: [process.execPath, "-e", "process.stdout.write('ok')"] }],
	}, null, 2));
	return { root, config };
}

test("AIOS gate includes untracked files in the fixed diff and tree", async () => {
	const { root, config } = await fixture();
	const evidence = join(root, "evidence");
	const raw = execFileSync(process.execPath, [script, "--repo", root, "--config", config, "--evidence", evidence, "--stage", "all", "--json"], { encoding: "utf8" });
	const summary = JSON.parse(raw);
	assert.equal(summary.status, "PASS");
	const diff = await readFile(join(evidence, "diff.patch"), "utf8");
	assert.match(diff, /new\.txt/);
	const tree = JSON.parse(await readFile(join(evidence, "tree.json"), "utf8"));
	assert.deepEqual(tree.files.map((entry) => entry.path), ["new.txt", "src.txt"]);
	assert.equal(JSON.parse(await readFile(join(evidence, "checks.json"), "utf8")).pass, true);
});

test("AIOS gate blocks an out-of-scope change", async () => {
	const { root, config } = await fixture();
	await writeFile(join(root, "outside.txt"), "blocked\n");
	const evidence = join(root, "evidence");
	let error;
	try {
		execFileSync(process.execPath, [script, "--repo", root, "--config", config, "--evidence", evidence, "--stage", "preflight", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch (caught) {
		error = caught;
	}
	assert.equal(error?.status, 1);
	const summary = JSON.parse(await readFile(join(evidence, "summary.json"), "utf8"));
	assert.equal(summary.status, "BLOCKED");
});

test("AIOS review stages freeze deterministic evidence for the requested pass", async () => {
	const { root, config } = await fixture();
	const evidence = join(root, "review-evidence");
	const raw = execFileSync(process.execPath, [script, "--repo", root, "--config", config, "--evidence", evidence, "--stage", "security-review", "--json"], { encoding: "utf8" });
	const summary = JSON.parse(raw);
	assert.equal(summary.status, "PASS");
	assert.match(await readFile(join(evidence, "review-input.md"), "utf8"), /requested pass: security-review/);
});
