#!/usr/bin/env node
/**
 * The dev container (.devcontainer/devcontainer.json) stays the CI
 * "Packages (Linux)" job on a contributor's machine: the same Ubuntu release
 * and Node major, every apt package the job installs, pnpm from corepack, and
 * the image and Features pinned so neither can change after review.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

// devcontainer.json is JSONC; this file keeps its comments on lines of their own.
const container = JSON.parse(
  read(".devcontainer/devcontainer.json")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n"),
);

/** The `packages` job of ci.yml: from its key to the next job's key. */
const ci = read(".github/workflows/ci.yml");
const job = /^ {2}packages:\n([\s\S]*?)(?=^ {2}\S)/m.exec(ci.replace(/\r\n/g, "\n"))?.[1];
assert.ok(job, "ci.yml has no packages job");

const problems = [];

// Same Ubuntu release as the runner.
const runner = /runs-on:\s*ubuntu-(\d+\.\d+)/.exec(job)?.[1];
const RELEASES = { noble: "24.04" };
const image = String(container.image ?? "");
const imageTag = /:([^:@/]+)(?:@|$)/.exec(image)?.[1] ?? "";
const release = Object.entries(RELEASES).find(([name]) => imageTag.includes(name))?.[1] ?? /(\d+\.\d+)/.exec(imageTag)?.[1];
if (!/@sha256:[0-9a-f]{64}$/.test(image)) problems.push(`image ${image} is not pinned by @sha256 digest`);
if (release !== runner) problems.push(`image ${image} is Ubuntu ${release ?? "?"}, the CI job runs on ubuntu-${runner}`);

// Same Node major.
const ciNode = /node-version:\s*(\d+)/.exec(job)?.[1];
const node = container.features?.["ghcr.io/devcontainers/features/node:1"];
if (!node) problems.push("the node Feature is missing");
else {
  if (String(node.version) !== ciNode) problems.push(`Node ${node.version} in the container, ${ciNode} in CI`);
  if (node.pnpmVersion !== "none") problems.push('pnpm must come from corepack (packageManager), so set "pnpmVersion": "none"');
}

// Every apt package the CI job installs.
const aptList = (text) => (/apt-get install\s+((?:-\S+\s+)*)([^&\n]+)/.exec(text)?.[2] ?? "").trim().split(/\s+/).filter(Boolean);
const onCreate = String(container.onCreateCommand ?? "");
const ciPackages = aptList(job);
const ours = new Set(aptList(onCreate));
assert.ok(ciPackages.length > 0, "found no apt-get install in the CI packages job");
for (const pkg of ciPackages) if (!ours.has(pkg)) problems.push(`CI installs ${pkg}; the dev container does not`);

// pnpm at the packageManager version, and the install CI runs.
if (!/\bcorepack enable\b/.test(onCreate)) problems.push("onCreateCommand does not run corepack enable");
if (!/\bpnpm install --frozen-lockfile\b/.test(onCreate)) problems.push("onCreateCommand does not run pnpm install --frozen-lockfile");

// Every Feature locked to a digest.
const lockPath = ".devcontainer/devcontainer-lock.json";
if (!existsSync(join(root, lockPath))) problems.push(`${lockPath} is missing (run: npx @devcontainers/cli upgrade --workspace-folder .)`);
else {
  const locked = JSON.parse(read(lockPath)).features ?? {};
  for (const id of Object.keys(container.features ?? {})) {
    if (!/^sha256:[0-9a-f]{64}$/.test(locked[id]?.integrity ?? "")) problems.push(`Feature ${id} is not locked in ${lockPath}`);
  }
}

assert.deepEqual(problems, [], problems.join("\n"));
console.log(`dev container: ok (ubuntu-${runner}, Node ${ciNode}, ${ciPackages.length} CI apt packages)`);
