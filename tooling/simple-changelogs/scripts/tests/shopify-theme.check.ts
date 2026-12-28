import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { file } from "bun";
import {
  type Attempt,
  audit,
  digest,
  establishBaseline,
  type Plan,
  scope,
  sha256,
  type Target,
} from "../../../../skills/simple-changelogs-shopify/scripts/evidence.ts";
import {
  checkAncestry,
  fromGit,
  type Runner,
  readTheme,
} from "../../../../skills/simple-changelogs-shopify/scripts/read.ts";

const store = "example-qa.myshopify.com";
const preview = "111";
const live = "222";
const cart = "assets/cart.js";
const hero = "sections/banner.liquid";
const paths = [cart, hero];
const base = { [cart]: sha256("before"), [hero]: sha256("same") };
const reviewed = { ...base, [cart]: sha256("after") };
const plan: Plan = {
  baseline: {
    commit: "a".repeat(40),
    digest: digest(base),
    files: base,
    liveReads: 2,
    readbacks: [0, 1].map((n) => ({
      at: new Date(n).toISOString(),
      digest: digest(base),
      role: "live" as const,
    })),
    schema: "shopify-theme-v1",
    scope: "pinned-files-only",
    status: "verified-live",
    store,
    theme: live,
    themeCheck: "passed",
  },
  live,
  paths,
  preview,
  reviewed: "b".repeat(40),
  store,
  visible: { [cart]: "You can now remove a cart item on mobile." },
};
const draft: Target = { role: "unpublished", store, theme: preview };
const good = (target: Target) => ({
  ...target,
  checked: true,
  files: reviewed,
  warnings: 0,
});

test("reports scoped Git, preview and two fresh live reads, with internal rollback and reviewed merchant copy", () => {
  const reads: string[] = [];
  const result = audit(plan, base, reviewed, (target) => {
    reads.push(target.theme);
    return good(target);
  });
  expect(reads).toEqual([preview, live, live]);
  expect(result.receipt).toMatchObject({
    changed: [{ path: cart, previous: base[cart], reviewed: reviewed[cart] }],
    files: reviewed,
  });
  expect(result.internal.merchantDraft).toEqual([
    "You can now remove a cart item on mobile.",
  ]);
  expect(result.internal.rollbackReference).toBe(plan.baseline.commit);
  expect(result.internal.demoChecklist.join(" ")).toContain("mobile cart");
});

test("previous live is not a release even when preview matches", () => {
  const result = audit(plan, base, reviewed, (target) => ({
    ...good(target),
    files: target.theme === live ? base : reviewed,
  }));
  expect(result.internal.firstLive.comparison).toContainEqual({
    path: cart,
    state: "previous",
  });
  expect(result.receipt).toBeUndefined();
});
test("even an unchanged path edited directly in Shopify invalidates verification at any read", () => {
  for (const at of [1, 2, 3]) {
    let reads = 0;
    const result = audit(plan, base, reviewed, (target) => {
      reads += 1;
      return reads === at
        ? {
            ...good(target),
            files: { ...reviewed, [hero]: sha256("direct edit") },
          }
        : good(target);
    });
    expect(JSON.stringify(result)).toContain("drift");
    expect(result.receipt).toBeUndefined();
  }
});
test("never misreport wrong identity, partial results, invalid checks or substituted baselines", () => {
  for (const change of [
    { store: "another.myshopify.com" },
    { theme: preview },
    { role: "unpublished" as const },
  ]) {
    expect(() =>
      audit(plan, base, reviewed, (t) =>
        t.theme === live ? { ...good(t), ...change } : good(t)
      )
    ).toThrow("identity");
  }
  expect(
    audit(plan, base, reviewed, (t) => ({
      ...good(t),
      files: { [cart]: reviewed[cart] },
    })).receipt
  ).toBeUndefined();
  expect(
    audit(plan, base, reviewed, (t) => ({ ...good(t), checked: false })).receipt
  ).toBeUndefined();
  expect(() => audit({ ...plan, live: "333" }, base, reviewed, good)).toThrow(
    "baseline"
  );
  expect(() => audit(plan, reviewed, reviewed, good)).toThrow("Baseline");
  expect(() =>
    audit({ ...plan, visible: { [hero]: "Guess" } }, base, reviewed, good)
  ).toThrow("outcome");
  expect(() => audit({ ...plan, paths: [cart] }, base, reviewed, good)).toThrow(
    "Scope changed"
  );
});
test("reject globs, configuration, pasted flags, traversal, collisions and unpinned roles", () => {
  for (const path of [
    "assets/*.css",
    "assets/../other.js",
    "config/settings_data.json",
    "--live",
    "assets/.env.js",
    "assets/CART.js",
  ]) {
    expect(() => scope([cart, path])).toThrow();
  }
  expect(() => readTheme({ ...draft, theme: "--live" }, paths)).toThrow(
    "decimal"
  );
});

function fixture(target: Target, fail = "") {
  const calls: string[] = [];
  const scratch: string[] = [];
  const theme = {
    id: target.theme,
    processing: false,
    role: target.role,
    storeDomain: store,
  };
  const pull = (args: string[], cwd: string) => {
    const directory = args[args.indexOf("--path") + 1];
    if (!directory || dirname(directory) !== cwd) {
      throw new Error("Unexpected scratch path");
    }
    scratch.push(directory);
    expect(args).toContain(target.store);
    expect(args).toContain(target.theme);
    expect(args.filter((item) => item === "--only")).toHaveLength(2);
    mkdirSync(join(directory, "assets"));
    mkdirSync(join(directory, "sections"));
    if (fail !== "missing") {
      writeFileSync(join(directory, cart), "after");
    }
    writeFileSync(join(directory, hero), "same");
    if (fail === "extra") {
      writeFileSync(join(directory, "assets/unrequested.js"), "no");
    }
    return {
      directory,
      status: fail === "skipped" ? "skipped" : "success",
      theme:
        fail === "store"
          ? { ...theme, storeDomain: "wrong.myshopify.com" }
          : theme,
    };
  };
  const library = () => {
    const themes = [
      { ...theme, role: fail === "draft" ? "unpublished" : target.role },
      ...(target.role === "live" ? [] : [{ id: live, role: "live" }]),
    ];
    return fail === "legacy" ? themes : { themes };
  };
  const cli: Runner = (command, args, cwd) => {
    calls.push(command);
    if (command === "list") {
      return library();
    }
    if (command === "info") {
      return args.includes("--theme")
        ? { theme }
        : {
            cliVersion: fail === "version" ? "3.0.0" : "5.2.3",
            storeDomain: store,
          };
    }
    if (command === "check") {
      expect(args).toContain("theme-check:recommended");
      expect(args).toContain("--no-allow-custom-checks");
      return {
        errorCount: 0,
        issues: [],
        valid: fail !== "checks",
        warningCount: 0,
      };
    }
    return pull(args, cwd);
  };
  return { calls, cli, scratch };
}

test("CLI 5.2.3 fixtures cover list + info + scoped pull + check and fresh scratch cleanup", () => {
  const dirs: string[] = [];
  const result = audit(plan, base, reviewed, (target, keys) => {
    const { cli, scratch, calls } = fixture(target);
    const output = readTheme(target, keys, cli);
    dirs.push(...scratch);
    expect(calls).toEqual(["info", "list", "info", "pull", "check"]);
    return output;
  });
  expect(result.status).toBe("verified-live");
  expect(new Set(dirs).size).toBe(3);
  expect(dirs.some((path) => existsSync(path))).toBe(false);
});
for (const failure of [
  "legacy",
  "version",
  "draft",
  "missing",
  "extra",
  "checks",
  "store",
  "skipped",
]) {
  test(`CLI refuses ${failure}`, () => {
    const target: Target = { role: "live", store, theme: live };
    const { cli, scratch } = fixture(target, failure);
    expect(() => readTheme(target, paths, cli)).toThrow();
    expect(scratch.some((path) => existsSync(path))).toBe(false);
  });
}
test("read exact Git blobs rather than worktree; reject symlinks and reverse history", () => {
  const cwd = mkdtempSync(join(tmpdir(), "theme-fixture-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=qa@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd, encoding: "utf8" }
    ).trim();
  try {
    git("init", "-q");
    mkdirSync(join(cwd, "assets"));
    writeFileSync(join(cwd, cart), "before");
    git("add", cart);
    git("commit", "-qm", "base");
    const before = git("rev-parse", "HEAD");
    writeFileSync(join(cwd, cart), "after");
    git("commit", "-qam", "reviewed");
    const after = git("rev-parse", "HEAD");
    writeFileSync(join(cwd, cart), "unstaged");
    checkAncestry(cwd, before, after);
    expect(() => checkAncestry(cwd, after, before)).toThrow();
    expect(fromGit(cwd, after, [cart])[cart]).toBe(reviewed[cart]);
    expect(fromGit(cwd, before, [cart])[cart]).toBe(base[cart]);
    expect(() => fromGit(cwd, after, [hero])).toThrow();
    const blob = git("hash-object", "-w", cart);
    git("update-index", "--add", "--cacheinfo", "120000", blob, cart);
    git("commit", "-qm", "link");
    expect(() => fromGit(cwd, git("rev-parse", "HEAD"), [cart])).toThrow(
      "non-regular"
    );
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
});
test("preview approval cannot replace trusted live evidence", () => {
  expect(() =>
    audit(
      {
        ...plan,
        baseline: { ...plan.baseline, digest: sha256("wrong files") },
      },
      base,
      reviewed,
      good
    )
  ).toThrow("baseline");
  expect(() => audit({ ...plan, preview: live }, base, reviewed, good)).toThrow(
    "differ"
  );
  expect(() => audit({ ...plan, visible: {} }, base, base, good)).toThrow(
    "No scoped"
  );
  expect(
    audit({ ...plan, visible: {} }, base, reviewed, good).internal.merchantDraft
  ).toEqual([]);
});

test("theme companion stays discoverable without claiming the root release train", async () => {
  const root = join(import.meta.dir, "../../../..");
  const name = "simple-changelogs-shopify";
  const dir = join(root, "skills", name);
  const mapping = await file(join(root, "skills.sh.json")).json();
  const manifest = await file(join(root, "distribution-manifest.json")).json();
  expect(
    mapping.groupings.flatMap((group: { skills: string[] }) => group.skills)
  ).toContain(name);
  expect(manifest.distributions).toContainEqual({ guidanceVersion: 30, name });
  expect(await file(join(dir, "changelog-provider.json")).json()).toEqual({
    distribution: "shopify-theme",
    features: [],
    guidanceVersion: 30,
    provider: "simple-changelogs",
    receiptVersions: [],
    requestVersions: [],
    schemaVersion: 1,
  });
  expect(existsSync(join(dir, "scripts/setup.ts"))).toBe(false);
  expect(existsSync(join(dir, "scripts/handoff.ts"))).toBe(false);
  const backfill = await file(join(dir, "references/backfill.md")).text();
  expect(backfill).toContain("Git only");
  expect(backfill).toContain("Never synthesize");
});

const firstPlan = {
  live,
  operation: "baseline" as const,
  paths,
  reviewed: plan.baseline.commit,
  store,
};

test("two observed reads bootstrap later verification, never a historical release", () => {
  const ids: string[] = [];
  const observed = establishBaseline(firstPlan, base, (target) => {
    ids.push(target.theme);
    return { ...good(target), files: base };
  });
  expect(ids).toEqual([live, live]);
  expect(observed.status).toBe("observed-baseline");
  expect(observed).not.toHaveProperty("changed");
  expect(observed).not.toHaveProperty("merchantDraft");
  expect(observed.readbacks).toHaveLength(2);
  expect(observed.readbacks[0]?.role).toBe("live");
  expect(
    audit({ ...plan, baseline: observed }, base, reviewed, good).status
  ).toBe("verified-live");
  expect(() =>
    audit(
      { ...plan, baseline: { ...observed, readbacks: [] } },
      base,
      reviewed,
      good
    )
  ).toThrow("baseline");
});

test("baseline fails closed on drift during the second read, wrong role, incomplete scope, or unapproved purpose", () => {
  let n = 0;
  expect(() =>
    establishBaseline(firstPlan, base, (target) => {
      n += 1;
      return { ...good(target), files: n === 1 ? base : reviewed };
    })
  ).toThrow("drift");
  expect(n).toBe(2);
  expect(() =>
    establishBaseline(firstPlan, base, () => ({ ...good(draft), files: base }))
  ).toThrow("identity");
  expect(() =>
    establishBaseline(firstPlan, { [cart]: base[cart] }, good)
  ).toThrow("scope");
  expect(() =>
    establishBaseline({ ...firstPlan, ...plan }, base, good)
  ).toThrow("separately approved");
});

test("baseline reports only scoped discrepancies and identifies a failed check", () => {
  expect(() =>
    establishBaseline(firstPlan, base, (target) => ({
      ...good(target),
      files: { [cart]: reviewed[cart] },
    }))
  ).toThrow(`drift: ${cart}; missing: ${hero}`);
  expect(() =>
    establishBaseline(firstPlan, base, (target) => ({
      ...good(target),
      checked: false,
      files: base,
    }))
  ).toThrow("Baseline blocked: Theme Check did not pass");
});

test("CLI baseline refuses an incomplete pull with its missing path, or a failed Theme Check", () => {
  for (const [fault, reason] of [
    ["missing", `missing: ${cart}`],
    ["checks", "Theme Check did not pass"],
  ] as const) {
    expect(() =>
      establishBaseline(
        { ...firstPlan, reviewed: plan.reviewed },
        reviewed,
        (target, keys) => readTheme(target, keys, fixture(target, fault).cli)
      )
    ).toThrow(reason);
  }
});

test("unsafe merchant notes stop before any theme read", () => {
  let reads = 0;
  for (const note of [
    "Authorization: Bearer FAKE_AUTH_CANARY",
    "https://fixture:FAKE_AUTH_CANARY@example.invalid",
    "api_key=FAKE_AUTH_CANARY",
    "github_pat_FAKE_AUTH_CANARY",
    "glpat-FAKE_AUTH_CANARY",
    "sk_live_FAKE_AUTH_CANARY",
    "Approved\r--confirm",
    "Review\u202e approved",
  ]) {
    expect(() =>
      audit({ ...plan, visible: { [cart]: note } }, base, reviewed, (t) => {
        reads += 1;
        return good(t);
      })
    ).toThrow("reviewed one-line outcome");
  }
  expect(reads).toBe(0);
});

test("blocked plan diagnostics omit private arguments", () => {
  const script = join(
    import.meta.dir,
    "../../../../skills/simple-changelogs-shopify/scripts/theme.ts"
  );
  const result = spawnSync(
    process.execPath,
    [script, "baseline", store, live, "FAKE_AUTH_CANARY", "0".repeat(64), "."],
    { encoding: "utf8" }
  );
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stderr).attempts).toEqual([]);
  expect(JSON.parse(result.stderr).status).toBe("blocked");
  expect(result.stdout + result.stderr).not.toContain("FAKE_AUTH_CANARY");
});

test("failed second check retains safe ordered evidence, no receipt", () => {
  const attempts: Attempt[] = [];
  const read = (target: Target) => {
    if (attempts.length === 1) {
      throw new Error("FAKE_AUTH_CANARY");
    }
    return { ...good(target), files: base };
  };
  expect(() => establishBaseline(firstPlan, base, read, attempts)).toThrow();
  expect(attempts.map(({ role, state }) => [role, state])).toEqual([
    ["live", "checked"],
    ["live", "failed"],
  ]);
  expect(JSON.stringify(attempts)).not.toContain("FAKE_AUTH_CANARY");
  for (const item of attempts) {
    expect(new Date(item.completedAt).toISOString()).toBe(item.completedAt);
  }
});
