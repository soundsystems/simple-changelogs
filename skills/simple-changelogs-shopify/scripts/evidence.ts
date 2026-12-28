import { createHash } from "node:crypto";

import { safeOutcome } from "./lib/localization.ts";

export type Hashes = Record<string, string>;
export interface Target {
  role: "live" | "unpublished";
  store: string;
  theme: string;
}
export interface Observation extends Target {
  checked: boolean;
  files: Hashes;
  warningChecks?: string[];
  warnings: number;
}
export type ReadTheme = (target: Target, paths: string[]) => Observation;

export const sha256 = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

const STORE = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.myshopify\.com$/u;
const THEME = /^[1-9]\d{0,19}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const HASH = /^[a-f0-9]{64}$/u;
// Explicitly scoped, flat code files only. No template settings, shopper data,
// wildcard patterns, local settings, dot paths or custom Theme Check code.
const FILE =
  /^(?:(?:blocks|sections|layout|snippets|templates)\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.liquid|assets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:css|js)(?:\.liquid)?)$/u;

export function requireEvidence(value: unknown, reason: string): asserts value {
  if (!value) {
    throw new Error(reason);
  }
}

export function validateTarget(target: Target) {
  requireEvidence(
    typeof target.store === "string" && STORE.test(target.store),
    "Invalid canonical store"
  );
  requireEvidence(
    typeof target.theme === "string" && THEME.test(target.theme),
    "A decimal theme ID string is required"
  );
  requireEvidence(
    target.role === "live" || target.role === "unpublished",
    "Invalid role"
  );
}

export function scope(paths: string[]) {
  requireEvidence(
    Array.isArray(paths) && paths.length > 0 && paths.length <= 100,
    "Need 1–100 pinned paths"
  );
  requireEvidence(
    paths.every(
      (path) =>
        typeof path === "string" && FILE.test(path) && !path.includes("..")
    ),
    "Unsupported path"
  );
  requireEvidence(
    new Set(paths.map((path) => path.toLowerCase())).size === paths.length,
    "Duplicate path"
  );
  return [...paths].sort();
}

export function pin(commit: string) {
  requireEvidence(
    typeof commit === "string" && SHA.test(commit),
    "Use a full Git commit SHA"
  );
  return commit;
}

export function digest(files: Hashes) {
  return sha256(
    JSON.stringify(
      scope(Object.keys(files)).map((path) => {
        const hash = files[path];
        requireEvidence(
          typeof hash === "string" && HASH.test(hash),
          "Invalid content hash"
        );
        return [path, hash];
      })
    )
  );
}

interface LiveRead {
  at: string;
  digest: string;
  role: "live";
  warningChecks?: string[];
  warnings?: number;
}
export interface Baseline {
  commit: string;
  digest: string;
  files: Hashes;
  liveReads: 2;
  readbacks: LiveRead[];
  schema: "shopify-theme-v1";
  scope: "pinned-files-only";
  status: "verified-live" | "observed-baseline";
  store: string;
  theme: string;
  themeCheck: "passed";
}

export interface Plan {
  baseline: Baseline;
  live: string;
  paths: string[];
  preview: string;
  reviewed: string;
  store: string;
  // A reviewed fact is keyed by path. Missing notes stay internal; never
  // manufacture visible changes from filenames, dates or commit messages.
  visible: Record<string, string>;
}

function validReads(baseline: Baseline) {
  const records = baseline.readbacks;
  return (
    baseline.scope === "pinned-files-only" &&
    Array.isArray(records) &&
    records.length === 2 &&
    records.every(
      (entry) =>
        entry.role === "live" &&
        entry.digest === baseline.digest &&
        typeof entry.at === "string" &&
        Number.isFinite(Date.parse(entry.at)) &&
        new Date(entry.at).toISOString() === entry.at
    ) &&
    String(records[0]?.at) <= String(records[1]?.at)
  );
}

export function validatePlan(plan: Plan) {
  const paths = scope(plan.paths);
  const { baseline, store, live, preview } = plan;
  validateTarget({ role: "unpublished", store, theme: preview });
  validateTarget({ role: "live", store, theme: live });
  requireEvidence(live !== preview, "Preview and live IDs must differ");
  requireEvidence(
    baseline.schema === "shopify-theme-v1" &&
      baseline.liveReads === 2 &&
      baseline.themeCheck === "passed" &&
      baseline.digest === digest(baseline.files) &&
      (baseline.status === "verified-live" ||
        baseline.status === "observed-baseline") &&
      validReads(baseline) &&
      baseline.store === store &&
      baseline.theme === live,
    "Different baseline target; re-establish baseline"
  );
  requireEvidence(
    pin(plan.reviewed) !== pin(baseline.commit),
    "Unchanged commit"
  );
  requireEvidence(
    JSON.stringify(paths) ===
      JSON.stringify(scope(Object.keys(baseline.files))),
    "Scope changed; re-establish baseline"
  );
  return paths;
}

export function compare(
  paths: string[],
  base: Hashes,
  reviewed: Hashes,
  current: Hashes
) {
  return paths.map((path) => {
    const actual = current[path];
    const expected = reviewed[path];
    const prior = base[path];
    if (!actual) {
      return { path, state: "missing" };
    }
    if (actual === expected) {
      return { path, state: actual === prior ? "unchanged" : "reviewed" };
    }
    return { path, state: actual === prior ? "previous" : "drift" };
  });
}

function match(target: Target, paths: string[], actual: Observation) {
  requireEvidence(
    actual.store === target.store &&
      actual.theme === target.theme &&
      actual.role === target.role,
    "Shopify identity changed"
  );
  requireEvidence(
    Object.keys(actual.files).every((key) => paths.includes(key)),
    "Unexpected file"
  );
  return actual;
}

const CART = /cart|buy-buttons|product-form/iu;
const SEARCH = /search|facet|collection/iu;
const HERO = /banner|hero|slideshow/iu;
const PRODUCT = /product|variant|builder/iu;
function demos(changes: string[]) {
  const checks = new Set(["Check the affected page on phone and desktop."]);
  for (const path of changes) {
    if (CART.test(path)) {
      checks.add(
        "Check mobile cart layout and keyboard access without placing an order."
      );
    }
    if (SEARCH.test(path)) {
      checks.add("Check suggestions, results, filters and clearing filters.");
    }
    if (HERO.test(path)) {
      checks.add("Check mobile crop, tap, swipe and desktop controls.");
    }
    if (PRODUCT.test(path)) {
      checks.add("Check variant switching and unavailable states.");
    }
  }
  return [...checks];
}

function notes(plan: Plan, changed: string[]) {
  requireEvidence(
    Boolean(plan.visible) &&
      typeof plan.visible === "object" &&
      !Array.isArray(plan.visible),
    "Missing visible outcomes map"
  );
  const outcomes = new Set<string>();
  for (const [path, note] of Object.entries(plan.visible)) {
    requireEvidence(
      changed.includes(path) && safeOutcome(note),
      "Use a reviewed one-line outcome for a changed file"
    );
    outcomes.add(note.trim());
  }
  return [...outcomes];
}

function inspect(
  target: Target,
  paths: string[],
  observation: Observation,
  base: Hashes,
  reviewed: Hashes
) {
  const result = match(target, paths, observation);
  const comparison = compare(paths, base, reviewed, result.files);
  return {
    ...target,
    checkedAt: new Date().toISOString(),
    comparison,
    exact:
      result.checked === true &&
      comparison.every(
        (file) => file.state === "reviewed" || file.state === "unchanged"
      ),
    themeCheck: result.checked,
    warningChecks: result.warningChecks,
    warnings: result.warnings,
  };
}

export interface BaselinePlan {
  live: string;
  operation: "baseline";
  paths: string[];
  reviewed: string;
  store: string;
}

export interface Attempt {
  completedAt: string;
  role: Target["role"];
  state: "checked" | "failed" | "mismatch";
}

function observeCheck<T>(
  attempts: Attempt[],
  role: Target["role"],
  check: () => T,
  matches: (result: T) => boolean
): T {
  let state: Attempt["state"] = "failed";
  try {
    const result = check();
    state = matches(result) ? "checked" : "mismatch";
    return result;
  } finally {
    attempts.push({ completedAt: new Date().toISOString(), role, state });
  }
}

// A fresh observation is not evidence that a deployment took place.
export function establishBaseline(
  plan: BaselinePlan,
  git: Hashes,
  read: ReadTheme,
  attempts: Attempt[] = []
): Baseline {
  requireEvidence(
    plan.operation === "baseline" &&
      Object.keys(plan).sort().join(",") ===
        "live,operation,paths,reviewed,store",
    "Use a separately approved baseline plan"
  );
  const paths = scope(plan.paths);
  const target: Target = { role: "live", store: plan.store, theme: plan.live };
  validateTarget(target);
  const commit = pin(plan.reviewed);
  const expected = digest(git);
  requireEvidence(
    JSON.stringify(paths) === JSON.stringify(scope(Object.keys(git))),
    "Incomplete baseline Git scope"
  );
  const observe = (): LiveRead => {
    const observed = match(target, paths, read(target, paths));
    const gaps = compare(paths, git, git, observed.files)
      .filter(({ state }) => state !== "unchanged")
      .map(({ path, state }) => `${state}: ${path}`);
    if (observed.checked !== true) {
      gaps.push("Theme Check did not pass");
    }
    requireEvidence(!gaps.length, `Baseline blocked: ${gaps.join("; ")}`);
    return {
      at: new Date().toISOString(),
      digest: expected,
      role: "live",
      warningChecks: observed.warningChecks,
      warnings: observed.warnings,
    };
  };
  const result: Baseline = {
    commit,
    digest: expected,
    files: git,
    liveReads: 2,
    readbacks: [
      observeCheck(attempts, "live", observe, () => true),
      observeCheck(attempts, "live", observe, () => true),
    ],
    schema: "shopify-theme-v1",
    scope: "pinned-files-only",
    status: "observed-baseline",
    store: plan.store,
    theme: plan.live,
    themeCheck: "passed",
  };
  requireEvidence(validReads(result), "Invalid readback chronology");
  return result;
}

// The reader must perform a fresh list/info/pull/check cycle on every call.
// The canonical receipt covers only scoped content, never publisher identity.
export function audit(
  plan: Plan,
  base: Hashes,
  reviewed: Hashes,
  read: ReadTheme,
  attempts: Attempt[] = []
) {
  const paths = validatePlan(plan);
  requireEvidence(
    digest(base) === digest(plan.baseline.files),
    "Baseline hashes do not match Git"
  );
  requireEvidence(
    JSON.stringify(scope(Object.keys(reviewed))) === JSON.stringify(paths),
    "Incomplete Git scope"
  );
  const reviewedDigest = digest(reviewed);
  const changed = paths.filter((path) => base[path] !== reviewed[path]);
  requireEvidence(changed.length, "No scoped Git changes");
  const merchantDraft = notes(plan, changed);
  const previewTarget: Target = {
    role: "unpublished",
    store: plan.store,
    theme: plan.preview,
  };
  const liveTarget: Target = {
    role: "live",
    store: plan.store,
    theme: plan.live,
  };
  const snapshot = (target: Target) =>
    observeCheck(
      attempts,
      target.role,
      () => inspect(target, paths, read(target, paths), base, reviewed),
      (result) => result.exact
    );
  const preview = snapshot(previewTarget);
  const firstLive = snapshot(liveTarget);
  const internal = {
    changed: changed.map((path) => ({
      path,
      previous: base[path],
      reviewed: reviewed[path],
    })),
    demoChecklist: demos(changed),
    firstLive,
    git: plan.reviewed,
    merchantDraft,
    preview,
    rollbackReference: plan.baseline.commit,
  };
  if (!(preview.exact && firstLive.exact)) {
    return { internal, status: "unverified" };
  }
  const secondLive = snapshot(liveTarget);
  if (!secondLive.exact) {
    return { internal: { ...internal, secondLive }, status: "unverified" };
  }
  return {
    internal: { ...internal, secondLive },
    receipt: {
      changed: internal.changed,
      checkedAt: new Date().toISOString(),
      commit: plan.reviewed,
      digest: reviewedDigest,
      files: reviewed,
      liveReads: 2,
      preview: plan.preview,
      previous: plan.baseline.commit,
      readbacks: [firstLive, secondLive].map(
        (observation): LiveRead => ({
          at: observation.checkedAt,
          digest: reviewedDigest,
          role: "live",
        })
      ),
      schema: "shopify-theme-v1",
      scope: "pinned-files-only",
      status: "verified-live",
      store: plan.store,
      theme: plan.live,
      themeCheck: "passed",
    },
    status: "verified-live",
  };
}
