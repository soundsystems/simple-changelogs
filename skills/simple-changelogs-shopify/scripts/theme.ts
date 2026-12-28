#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Attempt,
  audit,
  type BaselinePlan,
  digest,
  establishBaseline,
  type Plan,
  requireEvidence,
  sha256,
  validatePlan,
} from "./evidence.ts";
import { checkAncestry, fromGit, readTheme } from "./read.ts";

const attempts: Attempt[] = [];

function main([mode, store, theme, ...args]: string[]) {
  requireEvidence(
    store && theme,
    "Use preview STORE PREVIEW_ID PATH... or verify STORE LIVE_ID PLAN.json PLAN_SHA256 REPO"
  );
  if (mode === "compare-preview") {
    const [root, commit, ...paths] = args;
    requireEvidence(
      root && commit,
      "Use compare-preview STORE PREVIEW_ID REPO COMMIT PATH..."
    );
    const expected = fromGit(resolve(root), commit, paths);
    const observation = readTheme({ role: "unpublished", store, theme }, paths);
    const drift = paths.filter(
      (path) => expected[path] !== observation.files[path]
    );
    if (drift.length) {
      process.exitCode = 1;
    }
    return {
      commit,
      drift,
      status: "internal-preview-only",
      ...observation,
      digest: digest(observation.files),
    };
  }
  if (mode === "preview") {
    const observation = readTheme({ role: "unpublished", store, theme }, args);
    return {
      status: "internal-preview-only",
      ...observation,
      digest: digest(observation.files),
    };
  }
  requireEvidence(
    (mode === "verify" || mode === "baseline") && args.length === 3,
    "Invalid arguments"
  );
  const [file, expected, root] = args;
  requireEvidence(
    file && expected && root,
    "Pin the approved plan and Git repository"
  );
  const bytes = readFileSync(file);
  requireEvidence(sha256(bytes) === expected, "Plan changed since review");
  const plan = JSON.parse(bytes.toString("utf8")) as Plan | BaselinePlan;
  requireEvidence(
    plan.live === theme && plan.store === store,
    "Plan target mismatch"
  );
  const repo = resolve(root);
  if ("operation" in plan) {
    requireEvidence(
      mode === "baseline" && plan.operation === mode,
      "Plan operation mismatch"
    );
    return establishBaseline(
      plan,
      fromGit(repo, plan.reviewed, plan.paths),
      readTheme,
      attempts
    );
  }
  requireEvidence(mode === "verify", "Expected an approved baseline plan");
  const paths = validatePlan(plan);
  checkAncestry(repo, plan.baseline.commit, plan.reviewed);
  const result = audit(
    plan,
    fromGit(repo, plan.baseline.commit, paths),
    fromGit(repo, plan.reviewed, paths),
    readTheme,
    attempts
  );
  if (result.status !== "verified-live") {
    process.exitCode = 1;
  }
  return result;
}

try {
  process.stdout.write(
    `${JSON.stringify(main(process.argv.slice(2)), null, 2)}\n`
  );
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({
      attempts,
      reason:
        error instanceof SyntaxError
          ? "Invalid JSON"
          : "Verification blocked. Check private plan, target, Git and read access.",
      status: "blocked",
    })}\n`
  );
  process.exitCode = 1;
}
