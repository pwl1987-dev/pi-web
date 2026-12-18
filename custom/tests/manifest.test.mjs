import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const packageJson = JSON.parse(await readFile(new URL("../pi-package/package.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(new URL("../manifests/package-lock.json", import.meta.url), "utf8"));
const upstream = JSON.parse(await readFile(new URL("../manifests/upstream-baseline.json", import.meta.url), "utf8"));

test("custom package manifest points at its packaged extension", () => {
	assert.equal(packageJson.version, manifest.version);
	assert.equal(packageJson.pi.extensions[0], "./extensions/pi-quality.ts");
	assert.equal(packageJson.bin["aios-gate"], "./bin/aios-gate.mjs");
	assert.deepEqual(manifest.resources.extensions, packageJson.pi.extensions);
	assert.equal(manifest.runtime.credentials, "external");
	assert.match(upstream.baselineCommit, /^[0-9a-f]{40}$/);
	assert.equal(upstream.branch, "main");
});
