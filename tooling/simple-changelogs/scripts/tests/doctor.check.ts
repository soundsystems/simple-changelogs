import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { inspectProviderHealth } from "../doctor.ts";

const temporary: string[] = [];
const enumerateCall = /(?:readdir|opendir)(?:Sync)?\s*\(/u;
const write = async (path: string, content: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};
const json = (path: string, value: unknown) =>
  write(path, JSON.stringify(value));
const makeSkill = async (
  path: string,
  guidance: number,
  distribution = "full",
  fork = false
) => {
  await write(
    join(path, "SKILL.md"),
    `# Example skill\n${fork ? "Forked from `simple-changelogs` @ `abcdef0`. Custom workflow.\n" : ""}\nCurrent guidance version: ${guidance}\n${distribution === "web-cms" ? "Current CMS guidance version: 2\n" : ""}`
  );
  await json(join(path, "changelog-provider.json"), {
    distribution,
    guidanceVersion: guidance,
    provider: "simple-changelogs",
    schemaVersion: 1,
  });
};
const policy = (repo: string, distribution = "full") =>
  json(join(repo, ".simple-changelogs.json"), {
    developerChangelog: "required",
    distribution,
    ...(distribution === "full"
      ? { mobileReleaseNotePlacement: "store-only" }
      : {}),
    guidance: { backfillStatus: "not-applicable", version: 30 },
    newReleaseNoteSurfaces: "ask",
    schemaVersion: 1,
    signatures: "none",
  });
const fixture = async () => {
  const tmp = realpathSync(await mkdtemp(join(tmpdir(), "changelogs-doctor-")));
  temporary.push(tmp);
  const home = join(tmp, "home");
  const repo = join(tmp, "repo");
  const invoked = join(home, ".agents", "skills", "simple-changelogs");
  await mkdir(repo);
  await makeSkill(invoked, 30);
  await json(join(home, ".agents", ".skill-lock.json"), {
    skills: {
      "simple-changelogs": {
        ref: "v0.30.0",
        skillFolderHash: "a".repeat(40),
        skillPath: "skills/simple-changelogs/SKILL.md",
        source: "soundsystems/simple-changelogs",
      },
    },
  });
  return { home, invoked, repo };
};
const link = async (target: string, path: string) => {
  await mkdir(dirname(path), { recursive: true });
  await symlink(
    target,
    path,
    process.platform === "win32" ? "junction" : "dir"
  );
};
afterEach(async () => {
  await Promise.all(
    temporary
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true }))
  );
});

describe("Local provider doctor", () => {
  test("doctor source uses no directory enumeration and large unknown root stays partial", async () => {
    const input = await fixture();
    await policy(input.repo);
    const root = join(input.repo, ".agents", "skills");
    await mkdir(root, { recursive: true });
    await Promise.all(
      Array.from({ length: 1024 }, (_, index) =>
        mkdir(join(root, `entry-${index}`))
      )
    );
    const unknown = join(root, "custom-hidden-provider");
    await makeSkill(unknown, 8, "full", true);
    const source = readFileSync(
      resolve(import.meta.dir, "../doctor.ts"),
      "utf8"
    );
    expect(source).not.toMatch(enumerateCall);
    const result = inspectProviderHealth(input);
    expect(result.discovery).toBe("known-path-partial");
    expect(result.selection?.authority).toBe("known-path-partial");
    expect(result.selection?.versionRef).toBeNull();
    expect(
      result.inventory.some((item) => item.realPath === unknown)
    ).toBeFalse();
    expect(result.limits).toContain("Unknown custom providers");
    expect(result.writes).toEqual([]);
    expect(await readdir(root)).toHaveLength(1025);
  });

  test("extra provider files are uninspected and never prove complete identity", async () => {
    const input = await fixture();
    await policy(input.repo);
    const nested = join(input.invoked, "references");
    await mkdir(nested);
    await Promise.all(
      Array.from({ length: 512 }, (_, index) =>
        writeFile(join(nested, `entry-${index}.md`), "")
      )
    );
    const result = inspectProviderHealth(input);
    expect(result.inventory[0]?.identity).toBe("partial");
    expect(result.selection?.versionRef).toBeNull();
    expect(result.selection?.declaredRef).toBe("v0.30.0");
    expect(await readdir(nested)).toHaveLength(512);
    expect(result.writes).toEqual([]);
  });

  test("a CMS declaration cannot supply a Full version", async () => {
    const input = await fixture();
    await policy(input.repo);
    await json(join(input.home, ".agents", ".skill-lock.json"), {
      skills: {
        "simple-changelogs": {
          ref: "v0.31.0",
          skillFolderHash: "a".repeat(40),
          skillPath: "skills/simple-changelogs-cms/SKILL.md",
          source: "soundsystems/simple-changelogs",
        },
      },
    });
    const result = inspectProviderHealth(input);
    expect(result.selection).toBeNull();
    expect(result.inventory[0]).toMatchObject({
      declaredRef: null,
      declaredTree: null,
      versionConflict: true,
    });
    expect(result.problems.join(" ")).toContain("Conflicting");
  });

  test("rejects non-local roots before inspecting metadata", async () => {
    const input = await fixture();
    for (const repo of [
      "//invalid/share",
      "\\\\invalid\\share",
      "\\\\?\\UNC\\invalid\\share",
    ]) {
      expect(() => inspectProviderHealth({ ...input, repo })).toThrow(
        "Local paths required"
      );
    }
  });

  test("blank new repository stays unconfigured and untouched", async () => {
    const input = await fixture();
    const before = await readdir(input.repo);
    const result = inspectProviderHealth(input);
    expect(result.policy.state).toBe("absent");
    expect(result.selection).toBeNull();
    expect(result.inventory[0]?.versionRef).toBeNull();
    expect(result.inventory[0]?.declaredRef).toBe("v0.30.0");
    expect(result.invocationHints.every((hint) => !hint.mention)).toBeTrue();
    expect(result.recommendations.join(" ")).toContain("first write");
    expect(result.writes).toEqual([]);
    expect(await readdir(input.repo)).toEqual(before);
  });

  test("one direct global and linked Codex/Claude resolve to one target", async () => {
    const input = await fixture();
    await policy(input.repo);
    await write(
      join(input.repo, "AGENTS.md"),
      "Invoke Simple Changelogs for release notes."
    );
    const codex = join(input.home, ".codex", "skills", "simple-changelogs");
    const claude = join(input.home, ".claude", "skills", "simple-changelogs");
    await link(input.invoked, codex);
    await link(input.invoked, claude);
    const result = inspectProviderHealth({ ...input, invoked: codex });
    expect(result.problems).toEqual([]);
    expect(result.selection).toMatchObject({
      authority: "known-path-partial",
      declaredRef: "v0.30.0",
      distribution: "full",
      guidance: 30,
      path: input.invoked,
      versionRef: null,
    });
    expect(result.inventory).toHaveLength(1);
    expect(
      result.inventory[0]?.routes.filter(
        (route) =>
          route.scope === "global" && route.discovery === "link-or-junction"
      )
    ).toHaveLength(2);
    expect(result.invocationHints.some((hint) => hint.mention)).toBeTrue();
    expect(result.writes).toEqual([]);
  });

  test("matching metadata is partial and not proof of an identical copy", async () => {
    const input = await fixture();
    await policy(input.repo);
    const local = join(input.repo, ".agents", "skills", "simple-changelogs");
    await cp(input.invoked, local, { recursive: true });
    const result = inspectProviderHealth(input);
    expect(result.selection?.path).toBe(local);
    expect(result.selection?.versionEvidence).toBe("unknown");
    expect(result.selection?.versionRef).toBeNull();
    expect(result.localOverrides).toEqual([
      {
        path: local,
        reference: input.invoked,
        state: "matching-metadata-partial",
      },
    ]);
    expect(result.recommendations.join(" ")).toContain(
      "proven redundant copies after review"
    );
    expect(result.recommendations.join(" ")).toContain(
      "not the expected owner"
    );
  });

  test("older local guidance is a review prompt, not proof of stale package", async () => {
    const input = await fixture();
    await policy(input.repo);
    const local = join(input.repo, "skills", "simple-changelogs");
    await makeSkill(local, 19);
    const result = inspectProviderHealth(input);
    expect(result.selection).toMatchObject({
      guidance: 19,
      path: local,
      versionRef: null,
    });
    expect(result.localOverrides[0]?.state).toBe(
      "older-guidance-review-override"
    );
  });

  test("custom named fork pin outranks heuristic stale warning", async () => {
    const input = await fixture();
    await policy(input.repo);
    const local = join(input.repo, "skills", "project-changelog-maintainer");
    await makeSkill(local, 14, "full", true);
    const undiscovered = inspectProviderHealth(input);
    expect(
      undiscovered.inventory.some((item) => item.realPath === local)
    ).toBeFalse();
    const result = inspectProviderHealth({ ...input, providers: [local] });
    expect(result.selection?.path).toBe(local);
    expect(result.inventory.find((item) => item.realPath === local)?.pin).toBe(
      "abcdef0"
    );
    expect(result.localOverrides[0]?.state).toBe("declared-ancestry-review");
  });

  test("distinct global copies are not assumed to share updates", async () => {
    const input = await fixture();
    await policy(input.repo);
    const copy = join(input.home, ".codex", "skills", "simple-changelogs");
    await cp(input.invoked, copy, { recursive: true });
    const result = inspectProviderHealth(input);
    expect(result.inventory).toHaveLength(2);
    expect(
      result.inventory.find((item) => item.realPath === copy)?.metadataSha256
    ).toBe(
      result.inventory.find((item) => item.realPath === input.invoked)
        ?.metadataSha256
    );
    expect(
      result.inventory.every((item) => item.versionRef === null)
    ).toBeTrue();
    expect(result.selection).toBeNull();
  });

  test("narrow explicit distribution wins over other available globals", async () => {
    const input = await fixture();
    await policy(input.repo, "web");
    const web = join(input.home, ".agents", "skills", "simple-changelogs-web");
    await makeSkill(web, 30, "web");
    const shopify = join(
      input.home,
      ".agents",
      "skills",
      "simple-changelogs-shopify"
    );
    await makeSkill(shopify, 30, "shopify-theme");
    const result = inspectProviderHealth(input);
    expect(result.selection?.path).toBe(web);
    expect(result.selection?.versionRef).toBeNull();
    expect(
      result.inventory.find((item) => item.realPath === shopify)?.distribution
    ).toBe("shopify-theme");
  });

  test("legacy primary policy defaults to Full rather than global or invoked CMS", async () => {
    const input = await fixture();
    await policy(input.repo);
    const path = join(input.repo, ".simple-changelogs.json");
    const legacy = JSON.parse(await readFile(path, "utf8"));
    legacy.distribution = undefined;
    await json(path, legacy);
    expect(inspectProviderHealth(input).selection?.distribution).toBe("full");
    await rm(input.invoked, { force: true, recursive: true });
    const cms = join(input.home, ".agents", "skills", "simple-changelogs-cms");
    await makeSkill(cms, 30, "cms");
    const result = inspectProviderHealth({ ...input, invoked: cms });
    expect(result.policy.state).toBe("configured");
    expect(result.policy.distribution).toBeNull();
    expect(result.selection).toBeNull();
    expect(result.writes).toEqual([]);
  });

  test("legacy primary policy cannot select web-cms without its companion policy", async () => {
    const input = await fixture();
    await policy(input.repo);
    const path = join(input.repo, ".simple-changelogs.json");
    const legacy = JSON.parse(await readFile(path, "utf8"));
    legacy.distribution = undefined;
    await json(path, legacy);
    await rm(input.invoked, { force: true, recursive: true });
    const combined = join(
      input.home,
      ".agents",
      "skills",
      "simple-changelogs-web-cms"
    );
    await makeSkill(combined, 30, "web-cms");
    expect(
      inspectProviderHealth({ ...input, invoked: combined }).selection
    ).toBeNull();
    const local = join(input.repo, "skills", "simple-changelogs-web-cms");
    await makeSkill(local, 30, "web-cms");
    const result = inspectProviderHealth({ ...input, invoked: combined });
    expect(result.policy.state).toBe("configured");
    expect(result.selection).toBeNull();
    expect(result.writes).toEqual([]);
  });

  test("combined policy retains both saved guidance checkpoints", async () => {
    const input = await fixture();
    await policy(input.repo, "web-cms");
    await json(join(input.repo, ".simple-changelogs-cms.json"), {
      changelogPath: "CMS_CHANGELOG.json",
      cmsSurface: {
        access: "authenticated-operators",
        route: "/operator/changelog",
      },
      guidance: { backfillStatus: "not-applicable", version: 2 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
    });
    await makeSkill(
      join(input.home, ".agents", "skills", "simple-changelogs-web-cms"),
      30,
      "web-cms"
    );
    const result = inspectProviderHealth(input);
    expect(result.policy.savedGuidance).toBe(30);
    expect(result.policy.savedCmsGuidance).toBe(2);
    expect(result.selection?.distribution).toBe("web-cms");
  });

  test("linked instruction parent is not treated as repository evidence", async () => {
    const input = await fixture();
    const outside = join(input.home, "outside");
    await write(join(outside, "CLAUDE.md"), "Invoke Simple Changelogs.");
    await link(outside, join(input.repo, ".claude"));
    const result = inspectProviderHealth(input);
    expect(result.invocationHints.every((hint) => !hint.mention)).toBeTrue();
  });

  test("separate CMS track drift is visible even when primary guidance matches", async () => {
    const input = await fixture();
    await policy(input.repo, "web-cms");
    await json(join(input.repo, ".simple-changelogs-cms.json"), {
      changelogPath: "CMS_CHANGELOG.json",
      cmsSurface: {
        access: "authenticated-operators",
        route: "/operator/changelog",
      },
      guidance: { backfillStatus: "not-applicable", version: 1 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
    });
    await makeSkill(
      join(input.home, ".agents", "skills", "simple-changelogs-web-cms"),
      30,
      "web-cms"
    );
    const result = inspectProviderHealth(input);
    expect(result.selection?.guidance).toBe(30);
    expect(result.selection?.cmsGuidance).toBe(2);
    expect(result.policy.savedCmsGuidance).toBe(1);
    expect(result.recommendations.join(" ")).toContain(
      "separate CMS guidance differ"
    );
  });

  test("combined primary policy without a valid companion is not configured", async () => {
    const input = await fixture();
    await policy(input.repo, "web-cms");
    await makeSkill(
      join(input.home, ".agents", "skills", "simple-changelogs-web-cms"),
      30,
      "web-cms"
    );
    let result = inspectProviderHealth(input);
    expect(result.policy.state).toBe("incomplete");
    expect(result.selection).toBeNull();
    expect(result.recommendations.join(" ")).toContain("both valid policies");
    await json(join(input.repo, ".simple-changelogs-cms.json"), {
      guidance: { version: 2 },
    });
    result = inspectProviderHealth(input);
    expect(result.policy.state).toBe("malformed");
    expect(result.selection).toBeNull();
  });

  test("CMS matching metadata remains partial rather than confirmed fork identity", async () => {
    const input = await fixture();
    const global = join(
      input.home,
      ".agents",
      "skills",
      "simple-changelogs-cms"
    );
    const local = join(input.repo, "skills", "simple-changelogs-cms");
    await makeSkill(global, 30, "cms", true);
    await cp(global, local, { recursive: true });
    await json(join(input.home, ".agents", ".skill-lock.json"), {
      skills: {
        "simple-changelogs-cms": {
          ref: "v0.0.0",
          skillFolderHash: "b".repeat(40),
          skillPath: "skills/simple-changelogs-cms/SKILL.md",
          source: "soundsystems/simple-changelogs",
        },
      },
    });
    await json(join(input.repo, ".simple-changelogs-cms.json"), {
      changelogPath: "CMS_CHANGELOG.json",
      cmsSurface: {
        access: "authenticated-operators",
        route: "/operator/changelog",
      },
      guidance: { backfillStatus: "not-applicable", version: 30 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
    });
    const result = inspectProviderHealth({ ...input, invoked: global });
    expect(result.inventory.find((item) => item.realPath === local)?.pin).toBe(
      "abcdef0"
    );
    expect(result.localOverrides[0]?.state).toBe("matching-metadata-partial");
  });

  test("contradictory lock aliases never assign a declared or verified ref", async () => {
    const input = await fixture();
    await policy(input.repo);
    const alias = join(
      input.home,
      ".agents",
      "skills",
      "simple-changelogs-alias"
    );
    await link(input.invoked, alias);
    const peer = join(
      input.home,
      ".agents",
      "skills",
      "simple-changelogs-peer"
    );
    await cp(input.invoked, peer, { recursive: true });
    const tree = "a".repeat(40);
    const lock = (name: string, ref: string) => ({
      ref,
      skillFolderHash: tree,
      skillPath: `skills/${name}/SKILL.md`,
      source: "soundsystems/simple-changelogs",
    });
    await json(join(input.home, ".agents", ".skill-lock.json"), {
      skills: {
        "simple-changelogs": lock("simple-changelogs", "v0.30.0"),
        "simple-changelogs-alias": lock("simple-changelogs-alias", "v0.99.0"),
        "simple-changelogs-peer": lock("simple-changelogs-peer", "v0.30.0"),
      },
    });
    const result = inspectProviderHealth(input);
    expect(
      result.inventory.find((item) => item.realPath === input.invoked)
    ).toMatchObject({
      declaredRef: null,
      versionConflict: true,
      versionEvidence: "unknown",
      versionRef: null,
    });
    expect(result.selection).toBeNull();
    expect(result.problems.join(" ")).toContain(
      "Conflicting local installation declarations"
    );
  });

  test("even a negated mention is never reported as confirmed invocation", async () => {
    const input = await fixture();
    await policy(input.repo);
    await write(
      join(input.repo, "AGENTS.md"),
      "Do not invoke Simple Changelogs."
    );
    const result = inspectProviderHealth(input);
    expect(result.invocationHints.some((item) => item.mention)).toBeTrue();
    expect(result.recommendations.join(" ")).toContain(
      "invocation is unverified"
    );
  });

  test("competing repository-local owning distro blocks selection", async () => {
    const input = await fixture();
    await policy(input.repo, "web");
    const full = join(input.repo, "skills", "simple-changelogs");
    await makeSkill(full, 30);
    const web = join(input.repo, "skills", "simple-changelogs-web");
    await makeSkill(web, 30, "web");
    expect(inspectProviderHealth(input).selection).toBeNull();
  });

  test("malformed policy and unverifiable provider evidence cannot be treated as ready", async () => {
    const input = await fixture();
    await json(join(input.repo, ".simple-changelogs.json"), {
      distribution: "web",
    });
    const result = inspectProviderHealth(input);
    expect(result.policy.state).toBe("malformed");
    expect(result.selection).toBeNull();
    await write(join(input.invoked, "changelog-provider.json"), "{");
    const malformed = inspectProviderHealth(input);
    expect(malformed.problems.length).toBeGreaterThan(0);
    expect(malformed.selection).toBeNull();
  });

  test("stale installation lock does not invent a package version", async () => {
    const input = await fixture();
    await policy(input.repo);
    await write(
      join(input.invoked, "SKILL.md"),
      "# Changed\nCurrent guidance version: 30\n"
    );
    const result = inspectProviderHealth(input);
    expect(result.selection?.guidance).toBe(30);
    expect(result.selection?.versionRef).toBeNull();
    expect(result.inventory[0]?.declaredRef).toBe("v0.30.0");
    expect(result.inventory[0]?.identity).toBe("partial");
    expect(result.limits).toContain("not full-tree or version proof");
  });

  test("untrusted extra link is not read and explicit external provider is rejected", async () => {
    const input = await fixture();
    await policy(input.repo);
    const external = join(input.home, "unrelated.txt");
    await write(external, "unrelated");
    if (process.platform !== "win32") {
      await symlink(external, join(input.invoked, "extra.txt"));
      const result = inspectProviderHealth(input);
      expect(result.inventory[0]?.identity).toBe("partial");
      expect(result.selection?.versionRef).toBeNull();
    }
    const outside = join(input.home, "external-provider");
    await makeSkill(outside, 15);
    const linked = join(input.repo, "skills", "custom-provider");
    await link(outside, linked);
    const rejected = inspectProviderHealth({ ...input, providers: [linked] });
    expect(rejected.selection).toBeNull();
    expect(rejected.problems.join(" ")).toContain("outside repository");
    expect(
      rejected.inventory.some((item) => item.realPath === outside)
    ).toBeFalse();
  });
  // Opt-in native sandbox test; ordinary cross-platform runs need no macOS
  // sandbox utility. Run with SIMPLE_CHANGELOGS_DOCTOR_OFFLINE_TEST=1 on macOS.
  test.skipIf(
    process.platform !== "darwin" ||
      process.env.SIMPLE_CHANGELOGS_DOCTOR_OFFLINE_TEST !== "1"
  )("actual installed doctor works with network denied", async () => {
    const input = await fixture();
    await rm(input.invoked, { force: true, recursive: true });
    await cp(
      resolve(import.meta.dir, "../../../../skills/simple-changelogs"),
      input.invoked,
      { recursive: true }
    );
    await json(join(input.home, ".agents", ".skill-lock.json"), {
      skills: {
        "simple-changelogs": {
          ref: "v0.0.0",
          skillFolderHash: "a".repeat(40),
          skillPath: "skills/simple-changelogs/SKILL.md",
          source: "soundsystems/simple-changelogs",
        },
      },
    });
    const agentPath = join(input.home, ".codex", "skills", "simple-changelogs");
    await link(input.invoked, agentPath);
    const local = join(input.repo, "skills", "simple-changelogs");
    await makeSkill(local, 29);
    await policy(input.repo);
    const snapshot = async () => {
      const paths = (await readdir(input.repo, { recursive: true })).sort();
      return Promise.all(
        paths.map(async (path) => {
          try {
            return [
              path,
              (await readFile(join(input.repo, path))).toString("base64"),
            ];
          } catch {
            return [path, "directory"];
          }
        })
      );
    };
    const before = await snapshot();
    const profile = [
      "-p",
      "(version 1)(allow default)(deny network*)",
      process.execPath,
    ];
    // Prove the restriction is real using a synthetic local listen attempt.
    expect(() =>
      execFileSync(
        "/usr/bin/sandbox-exec",
        [
          ...profile,
          "-e",
          'Bun.listen({hostname:"127.0.0.1",port:0,socket:{data(){}}})',
        ],
        { stdio: ["ignore", "pipe", "pipe"] }
      )
    ).toThrow();
    const stdout = execFileSync(
      "/usr/bin/sandbox-exec",
      [
        ...profile,
        join(agentPath, "scripts", "doctor.ts"),
        "--repo",
        input.repo,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
          HOME: input.home,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    const result = JSON.parse(stdout) as ReturnType<
      typeof inspectProviderHealth
    >;
    expect(result.selection?.path).toBe(local);
    expect(result.localOverrides[0]?.state).toBe(
      "older-guidance-review-override"
    );
    expect(
      result.inventory.some((item) =>
        item.routes.some((route) => route.discovery === "link-or-junction")
      )
    ).toBeTrue();
    expect(result.invocationHints.every((hint) => !hint.mention)).toBeTrue();
    expect(result.problems).toEqual([]);
    expect(result.writes).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });
});
