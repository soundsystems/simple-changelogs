import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allGaps,
  MOBILE_FILE,
  mobileGap,
  mobileNotes,
  mobileWarnings,
  pairedReceipt,
} from "../lib/mobile.ts";
import { applySetup, inspectRepository, validateRepoPolicy } from "../setup.ts";

const temp: string[] = [];
const dir = async () => {
  const repo = await mkdtemp(join(tmpdir(), "notes-mobile-"));
  temp.push(repo);
  return repo;
};
afterEach(async () => {
  await Promise.all(
    temp.splice(0).map((repo) => rm(repo, { force: true, recursive: true }))
  );
});
const git = (repo: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { encoding: "utf8" }
  ).trim();
const policy = {
  developerChangelog: "required",
  distribution: "mobile",
  guidance: { backfillStatus: "not-applicable", version: 26 },
  newReleaseNoteSurfaces: "ask",
  schemaVersion: 1,
  signatures: "agent-and-timestamp",
};
const pair = {
  android: { build: "123" },
  ios: { build: "46" },
  version: "1.2.3",
};
const file = (repo: string, name: string, value: unknown) =>
  writeFile(join(repo, name), JSON.stringify(value));
test("Paired Mobile is offered only with both targets and only saved with consent", async () => {
  const configDirectory = await dir();
  const repo = await dir();
  const options = { configDirectory, distribution: "mobile" as const, repo };
  await file(repo, "app.json", { expo: { platforms: ["ios"] } });
  expect((await inspectRepository(options)).unresolvedQuestions).not.toContain(
    "paired-mobile"
  );
  await file(repo, ".simple-changelogs.json", policy);
  const apply = { ...options, confirm: true, pairedMobile: true };
  expect((await applySetup(apply)).status).toBe("blocked");
  await file(repo, "app.json", { expo: { platforms: ["ios", "android"] } });
  expect(
    (await inspectRepository(options)).guidanceUpdate?.questions
  ).toContain("paired-mobile");
  expect(
    (await inspectRepository({ ...options, distribution: "web" })).inventory
      .pairedMobileEligible
  ).toBeUndefined();
  expect(
    validateRepoPolicy({
      ...policy,
      crossSurfaceVersioning: "shared",
      pairedMobile: true,
    }).errors
  ).not.toEqual([]);
  expect((await applySetup(apply)).status).toBe("configured");
  expect(
    JSON.parse(await readFile(join(repo, ".simple-changelogs.json"), "utf8"))
  ).toEqual({ ...policy, pairedMobile: true });
  git(repo, "init", "-q");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "paired");
  expect(pairedReceipt(repo, pair)).toEqual({
    feature: "paired-mobile-v1",
    mobile: {
      ...pair,
      mode: "paired",
      sourceCommit: git(repo, "rev-parse", "HEAD"),
    },
    web: "independent",
  });
  expect(() =>
    pairedReceipt(repo, { ...pair, ios: { build: "-1" } })
  ).toThrow();
  await file(repo, ".simple-changelogs.json", policy);
  git(repo, "commit", "-qam", "off");
  expect(() => pairedReceipt(repo, pair)).toThrow();
  await file(repo, ".simple-changelogs.json", {
    pairedMobile: true,
    schemaVersion: 1,
  });
  git(repo, "commit", "-qam", "incomplete");
  expect(() => pairedReceipt(repo, pair)).toThrow();
});
const row = (
  id: string,
  visible = false,
  audience = "beta",
  date = "2026-12-11"
) => ({
  audience,
  date,
  id,
  items: [
    visible
      ? { productFacing: true }
      : { internalReason: "Staff only", productFacing: false },
  ],
  version: "1.2.3",
});
const history = {
  schemaVersion: 1,
  targetAudience: "beta",
  updates: [
    row("one", true),
    row("two"),
    row("three"),
    row("one", true, "production"),
    row("four"),
  ],
};
test("OTA tracks delivery IDs, not binary versions; beta gaps cannot be reset by production", () => {
  expect(allGaps(history)).toMatchObject([
    { audience: "beta", blocked: true, items: 3, updates: 3 },
    { audience: "production", blocked: false, updates: 0 },
  ]);
  expect(
    mobileGap({ ...history, updates: [...history.updates, row("five", true)] })
      .blocked
  ).toBeFalse();
  expect(
    mobileGap({
      ...history,
      updates: [row("first", true, "beta", "2026-11-10"), row("second")],
    }).blocked
  ).toBeTrue();
  expect(() => mobileGap({ ...history, targetAudience: "other" })).toThrow();
  for (const invalid of [
    [row("a"), row("a")],
    [{ ...row("a"), items: [{ productFacing: false }] }],
    [row("a", true, "beta", "2026-02-30")],
  ]) {
    expect(() => mobileGap({ ...history, updates: invalid })).toThrow();
  }
});
test("mobile prepare warns, then blocks; verify reads committed history even if locally changed", async () => {
  const repo = await dir();
  const request = { phase: "prepare", releaseTrain: "mobile" };
  await file(repo, MOBILE_FILE, {
    ...history,
    updates: history.updates.slice(0, 2),
  });
  expect((await mobileWarnings(repo, request))[0]).toContain(
    "1 mobile items since"
  );
  await file(repo, MOBILE_FILE, history);
  expect((await mobileNotes(repo))[0]).toContain(
    "BLOCKED: Mobile destination (beta)"
  );
  await expect(mobileWarnings(repo, request)).rejects.toThrow("Catch up");
  expect(
    await mobileWarnings(repo, { ...request, releaseTrain: "web" })
  ).toEqual([]);
  git(repo, "init", "-q");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "delivery");
  git(repo, "tag", "v1.2.3");
  const report = () =>
    execFileSync(
      process.execPath,
      [
        join(import.meta.dir, "../query.ts"),
        "gaps",
        "--since",
        "v1.2.3",
        "--repo",
        repo,
      ],
      { encoding: "utf8" }
    );
  expect(report()).toContain("3 mobile items since");
  await file(repo, MOBILE_FILE, { ...history, updates: [row("fix", true)] });
  expect(report()).toContain("3 mobile items since");
  expect(await mobileWarnings(repo, request)).toEqual([]);
  await expect(
    mobileWarnings(repo, {
      ...request,
      finalizedTargetRevision: git(repo, "rev-parse", "HEAD"),
      phase: "verify",
    })
  ).rejects.toThrow("Catch up");
});
test("web previews have a protected Home entry point and a footer archive only for approved surfaces", async () => {
  const texts = await Promise.all(
    ["", "-web", "-web-cms"].map((suffix) =>
      readFile(
        join(
          import.meta.dir,
          `../../../../skills/simple-changelogs${suffix}/references/release-note-surfaces.md`
        ),
        "utf8"
      )
    )
  );
  for (const text of texts) {
    for (const rule of [
      "without overrides",
      "reload, browser Back",
      "Close/Escape restores focus",
      "shared Preview footer",
      "signed-out denial",
      "empty notes",
      "archive route in production",
    ]) {
      expect(text).toContain(rule);
    }
  }
});

test("conflicting pairing and shared Web never modify the stored policy", async () => {
  const shared = { crossSurfaceVersioning: "shared" as const };
  const mixed = {
    sharedVersionLines: [
      { mode: "catch-up" as const, trains: ["web", "mobile"] },
    ],
  };
  const paired = { pairedMobile: true };
  const scenarios = [
    [shared, paired],
    [paired, shared],
    [paired, mixed],
    [mixed, paired],
  ] as const;
  await Promise.all(
    scenarios.map(async ([existing, change]) => {
      const configDirectory = await dir();
      const repo = await dir();
      const options = {
        configDirectory,
        confirm: true,
        distribution: "full" as const,
        repo,
      };
      const name = ".simple-changelogs.json";
      await file(repo, "app.json", { expo: { platforms: ["ios", "android"] } });
      const saved = JSON.stringify({
        ...policy,
        distribution: "full",
        mobileReleaseNotePlacement: "mobile-only",
        ...existing,
      });
      await writeFile(join(repo, name), saved);
      const result = await applySetup({ ...options, ...change });
      expect(result.errors.join(" ")).toContain("independent Web cadence");
      expect(result.status).toBe("blocked");
      expect(result.writes).toEqual([]);
      expect(await readFile(join(repo, name), "utf8")).toBe(saved);
    })
  );
});
