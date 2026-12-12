import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "bun";
import { validateRepoPolicy } from "../setup.ts";

export const MOBILE_FILE = ".simple-changelogs-mobile.json";
const revisionPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const day = /^\d{4}-\d{2}-\d{2}$/u;
const versionPattern = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/u;
const buildPattern = /^[1-9]\d*$/u;
const nativeTrain =
  /(?:^|[^a-z])(?:ios|android|mobile|native|testflight|ota)(?:$|[^a-z])/iu;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonempty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export class MobileError extends Error {}

const jsonData = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch (cause) {
    throw new MobileError("Invalid mobile release JSON.", { cause });
  }
};

const git = (repo: string, ...args: string[]) => {
  const result = spawnSync({
    cmd: ["git", "-C", repo, ...args],
    stderr: "pipe",
    stdout: "pipe",
  });
  if (!result.success) {
    throw new MobileError(
      "Could not verify mobile release input at the requested commit."
    );
  }
  return result.stdout.toString().trim();
};

export const pairedReceipt = (repo: string, input: unknown) => {
  const sourceCommit = git(repo, "rev-parse", "--verify", "HEAD^{commit}");
  const policy = jsonData(
    git(repo, "show", `${sourceCommit}:.simple-changelogs.json`)
  );
  if (validateRepoPolicy(policy).value?.pairedMobile !== true) {
    throw new MobileError(
      "A committed Paired Mobile opt-in with an independent Web cadence is required."
    );
  }
  if (
    !record(input) ||
    Object.keys(input).length !== 3 ||
    !nonempty(input.version) ||
    !versionPattern.test(input.version)
  ) {
    throw new MobileError(
      "Supply one public version (x.y.z), ios and android."
    );
  }
  const counter = (value: unknown) => {
    if (
      !record(value) ||
      Object.keys(value).length !== 1 ||
      !nonempty(value.build) ||
      !buildPattern.test(value.build)
    ) {
      throw new MobileError(
        "Each platform needs its own positive integer build string."
      );
    }
    return { build: value.build };
  };
  return {
    feature: "paired-mobile-v1",
    mobile: {
      android: counter(input.android),
      ios: counter(input.ios),
      mode: "paired",
      sourceCommit,
      version: input.version,
    },
    web: "independent",
  };
};

const limit = (value: unknown, fallback: number) => {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new MobileError(
      "Mobile update and day limits must be positive integers."
    );
  }
  return value;
};

const parseRow = (row: unknown) => {
  if (
    !(
      record(row) &&
      nonempty(row.id) &&
      nonempty(row.audience) &&
      nonempty(row.version) &&
      nonempty(row.date) &&
      day.test(row.date) &&
      Number.isFinite(Date.parse(row.date))
    ) ||
    new Date(row.date).toISOString().slice(0, 10) !== row.date ||
    !Array.isArray(row.items) ||
    !row.items.length
  ) {
    throw new MobileError(
      "Every mobile update needs id, version, YYYY-MM-DD and a nonempty items list."
    );
  }
  let visible = 0;
  for (const item of row.items) {
    if (
      !record(item) ||
      typeof item.productFacing !== "boolean" ||
      !(item.productFacing || nonempty(item.internalReason))
    ) {
      throw new MobileError(
        "Each mobile item needs productFacing; internal items require an internalReason."
      );
    }
    if (item.productFacing) {
      visible += 1;
    }
  }
  return {
    audience: row.audience,
    date: row.date,
    id: row.id,
    items: row.items.length,
    version: row.version,
    visible,
  };
};

// Count deliveries, not version changes: many OTAs can share the same version.
export const allGaps = (value: unknown) => {
  if (
    !record(value) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.updates) ||
    !value.updates.length
  ) {
    throw new MobileError(
      "Supply schemaVersion 1 and mobile updates in delivery order."
    );
  }
  const updateLimit = limit(value.updateLimit, 3);
  const dayLimit = limit(value.dayLimit, 30);
  const groups = new Map<string, ReturnType<typeof parseRow>[]>();
  for (const raw of value.updates) {
    const row = parseRow(raw);
    const list = groups.get(row.audience) ?? [];
    list.push(row);
    groups.set(row.audience, list);
  }
  return [...groups].map(([audience, rows]) =>
    countGap(rows, audience, updateLimit, dayLimit)
  );
};
export const mobileGap = (value: unknown) => {
  const reports = allGaps(value);
  const audience = record(value) ? value.targetAudience : null;
  const report =
    audience === undefined && reports.length === 1
      ? reports[0]
      : reports.find((r) => r.audience === audience);
  if (!report) {
    throw new MobileError(
      "Choose the exact targetAudience in the mobile history."
    );
  }
  return report;
};
const countGap = (
  rows: ReturnType<typeof parseRow>[],
  audience: string,
  updateLimit: number,
  dayLimit: number
) => {
  const ids = new Set<string>();
  let last: ReturnType<typeof parseRow> | undefined;
  let first = "";
  let newest = "";
  let updates = 0;
  let items = 0;
  for (const row of rows) {
    if (ids.has(row.id) || row.date < newest) {
      throw new MobileError("Use unique delivery ids in chronological order.");
    }
    ids.add(row.id);
    first ||= row.date;
    newest = row.date;
    if (row.visible > 0) {
      last = row;
      updates = 0;
      items = 0;
    } else {
      updates += 1;
      items += row.items;
    }
  }
  const days =
    (Date.parse(newest) - Date.parse(last?.date ?? first)) / 86_400_000;
  const blocked = updates >= updateLimit || days > dayLimit;
  const report = last ? `${last.version} (${last.date})` : "never";
  const message = `Mobile destination (${audience}): last product-facing entry ${report}; ${items} mobile items since, across ${updates} updates (${days} days).`;
  return { audience, blocked, days, items, message, updates };
};

export const readMobile = async (repo: string, revision?: string) => {
  if (revision) {
    if (!revisionPattern.test(revision)) {
      throw new MobileError("Invalid mobile verification revision.");
    }
    if (!git(repo, "ls-tree", "--name-only", revision, "--", MOBILE_FILE)) {
      return null;
    }
    return jsonData(git(repo, "show", `${revision}:${MOBILE_FILE}`));
  }
  const path = join(repo, MOBILE_FILE);
  try {
    if (!(await lstat(path)).isFile()) {
      throw new MobileError("Use a regular mobile audit file.");
    }
    return jsonData(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
};

export const loadMobile = async (repo: string, revision?: string) => {
  const raw = await readMobile(repo, revision);
  return raw === null ? null : mobileGap(raw);
};
export const mobileNotes = async (repo: string, revision?: string) => {
  const raw = await readMobile(repo, revision);
  return raw === null
    ? []
    : allGaps(raw)
        .filter((r) => r.updates > 0)
        .map((r) => (r.blocked ? "BLOCKED: " : "Warning: ") + r.message);
};
export const mobileWarnings = async (repo: string, request: unknown) => {
  if (
    !(
      record(request) &&
      ["verify", "prepare"].includes(String(request.phase)) &&
      (request.boundary === "store-release" ||
        nativeTrain.test(String(request.releaseTrain)))
    )
  ) {
    return [];
  }
  const gap = await loadMobile(
    repo,
    request.phase === "verify"
      ? String(request.finalizedTargetRevision)
      : undefined
  );
  if (!gap) {
    return [
      "Mobile destination unverified: check the regular-user feed or supply " +
        MOBILE_FILE +
        ".",
    ];
  }
  if (gap.blocked) {
    throw new MobileError(
      `${gap.message} Catch up the mobile feed before finalizing.`
    );
  }
  return gap.updates ? [gap.message] : [];
};
