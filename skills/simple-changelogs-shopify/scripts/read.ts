import { spawnSync } from "node:child_process";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type Hashes,
  pin,
  requireEvidence,
  scope,
  sha256,
  type Target,
  validateTarget,
} from "./evidence.ts";

export const VERSION = "5.2.3";
type Command = "info" | "pull" | "list" | "check";
export type Runner = (command: Command, args: string[], cwd: string) => unknown;

function git(repo: string, ...args: string[]) {
  const proc = spawnSync("git", ["--no-replace-objects", ...args], {
    cwd: repo,
    env: {
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
      PATH: process.env.PATH,
    },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
  });
  requireEvidence(
    proc.status === 0,
    "Git evidence unavailable or not an ancestor"
  );
  return proc.stdout;
}

export function fromGit(repo: string, commit: string, files: string[]) {
  const sha = pin(commit);
  requireEvidence(
    git(repo, "cat-file", "-t", sha).toString().trim() === "commit",
    "Not a Git commit"
  );
  const hashes: Hashes = {};
  for (const path of scope(files)) {
    const entry = git(repo, "ls-tree", sha, "--", path).toString();
    requireEvidence(
      entry.startsWith("100644 blob ") || entry.startsWith("100755 blob "),
      `Missing or non-regular Git file: ${path}`
    );
    hashes[path] = sha256(git(repo, "cat-file", "blob", `${sha}:${path}`));
  }
  return hashes;
}

export function checkAncestry(repo: string, previous: string, commit: string) {
  git(repo, "merge-base", "--is-ancestor", pin(previous), pin(commit));
}

// The command vocabulary is closed. Do not inherit Shopify flags, tokens,
// process-level startup hooks or an environment selected by a theme checkout.
const run: Runner = (command, args, cwd) => {
  const proc = spawnSync(
    "shopify",
    ["theme", command, "--no-input", "--json", ...args],
    {
      cwd,
      encoding: "utf8",
      env: {
        CI: "1",
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        SHOPIFY_CLI_NO_ANALYTICS: "1",
      },
      maxBuffer: 8 * 1024 * 1024,
      timeout: 60_000,
    }
  );
  requireEvidence(
    proc.status === 0,
    command === "check"
      ? "Theme Check failed or could not run. No receipt."
      : `Read-only Shopify ${command} failed; check existing access. No receipt.`
  );
  try {
    return JSON.parse(proc.stdout);
  } catch (cause) {
    throw new Error("Unexpected Shopify response", { cause });
  }
};

function record(value: unknown): Record<string, unknown> {
  requireEvidence(
    value && typeof value === "object" && !Array.isArray(value),
    "Unexpected CLI response"
  );
  return value as Record<string, unknown>;
}
function identity(data: unknown, target: Target) {
  const theme = record(data);
  requireEvidence(
    theme.storeDomain === target.store &&
      theme.role === target.role &&
      theme.id === target.theme,
    "Wrong store, role or ID"
  );
  return theme;
}

const CHECK_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,90}$/u;
const noCustom = "--no-allow-custom-checks";

function preflight(target: Target, cwd: string, cli: Runner) {
  const store = ["--store", target.store];
  const env = record(cli("info", [...store, noCustom], cwd));
  requireEvidence(
    env.storeDomain === target.store && env.cliVersion === VERSION,
    "Unexpected Shopify CLI version or store"
  );
  const inventory = record(cli("list", [...store, noCustom], cwd)).themes;
  requireEvidence(
    Array.isArray(inventory),
    "Expected Shopify CLI 5 theme list"
  );
  const themes = inventory.map(record);
  const selected = themes.filter((row) => row.id === target.theme);
  requireEvidence(
    selected.length === 1 &&
      selected[0]?.role === target.role &&
      selected[0]?.processing === false,
    "Theme missing, processing or wrong role"
  );
  requireEvidence(
    themes.filter((row) => row.role === "live").length === 1,
    "Ambiguous live theme"
  );
  identity(
    record(cli("info", [...store, "--theme", target.theme, noCustom], cwd))
      .theme,
    target
  );
}

function exactTree(directory: string, paths: string[]) {
  const files: Hashes = {};
  for (const entry of readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name)
      .slice(directory.length + 1)
      .replaceAll("\\", "/");
    if (entry.isDirectory()) {
      requireEvidence(
        paths.some((key) => key.startsWith(`${path}/`)),
        "Unexpected directory"
      );
    } else {
      const stat = lstatSync(join(directory, path));
      requireEvidence(
        paths.includes(path) &&
          entry.isFile() &&
          stat.isFile() &&
          stat.nlink === 1,
        "Unexpected or linked pull file"
      );
      files[path] = sha256(readFileSync(join(directory, path)));
    }
  }
  const missing = paths.filter((key) => !Object.hasOwn(files, key));
  requireEvidence(
    !missing.length,
    `Incomplete pull; missing: ${missing.join(", ")}`
  );
  return files;
}

export function readTheme(target: Target, files: string[], cli: Runner = run) {
  validateTarget(target);
  const paths = scope(files);
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "changelog-theme-")));
  try {
    preflight(target, cwd, cli);
    const directory = mkdtempSync(join(cwd, "pull-"));
    const response = record(
      cli(
        "pull",
        [
          "--store",
          target.store,
          "--theme",
          target.theme,
          "--path",
          directory,
          "--nodelete",
          noCustom,
          ...paths.flatMap((path) => ["--only", path]),
        ],
        cwd
      )
    );
    requireEvidence(
      response.status === "success" &&
        typeof response.directory === "string" &&
        resolve(cwd, response.directory) === directory,
      "Skipped or misdirected pull"
    );
    requireEvidence(
      identity(response.theme, target).processing === false,
      "Theme processing"
    );
    const hashes = exactTree(directory, paths);
    const checks = record(
      cli(
        "check",
        [
          "--path",
          directory,
          "--config",
          "theme-check:recommended",
          "--fail-level",
          "error",
          noCustom,
        ],
        cwd
      )
    );
    requireEvidence(
      checks.valid === true &&
        checks.errorCount === 0 &&
        typeof checks.warningCount === "number" &&
        Number.isSafeInteger(checks.warningCount) &&
        checks.warningCount >= 0 &&
        Array.isArray(checks.issues) &&
        checks.issues.every((issue) =>
          ["info", "warning"].includes(String(record(issue).severity))
        ),
      "Theme Check did not pass"
    );
    const warningChecks = checks.issues
      .map(record)
      .filter((item) => item.severity === "warning")
      .map((item) => {
        requireEvidence(
          typeof item.check === "string" && CHECK_NAME.test(item.check),
          "Unknown warning type"
        );
        return item.check;
      });
    requireEvidence(
      warningChecks.length === checks.warningCount,
      "Inconsistent warning count"
    );
    return {
      warningChecks: [...new Set(warningChecks)],
      ...target,
      checked: true,
      files: hashes,
      warnings: checks.warningCount,
    };
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}
