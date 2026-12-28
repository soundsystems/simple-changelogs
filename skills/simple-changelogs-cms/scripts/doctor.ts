#!/usr/bin/env bun

import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import { validateCmsPolicy, validateRepoPolicy } from "./setup.ts";

// Local evidence only: no candidate execution, Git, remotes or inferred invocation.
const agentHomePattern = /^\.[a-z0-9][a-z0-9-]{0,127}$/u;
const ownerNames = new Set([
  "full",
  "web",
  "mobile",
  "cms",
  "web-cms",
  "skill-repository",
]);
const markerName = "changelog-provider.json";
const skillName = "SKILL.md";
const maxFileBytes = 512 * 1024;
const knownNames = [
  "simple-changelogs",
  "simple-changelogs-cms",
  "simple-changelogs-mobile",
  "simple-changelogs-shopify",
  "simple-changelogs-skill-maintainer",
  "simple-changelogs-web",
  "simple-changelogs-web-cms",
] as const;
const maxAliases = 32;
const maxAgentHomes = 64;
const skillPathPattern = /^skills\/[a-z0-9-]+\/SKILL\.md$/u;
const treePattern = /^[\da-f]{40}$/u;
const safeName = /^[a-z0-9][a-z0-9-]{0,127}$/u;
const declaredPin = /^Forked from `[^\r\n`]+` @ `([\da-f]{7,64})`\./imu;
const invocationMention = /\bsimple[- ]changelogs\b|changelog-provider\.json/iu;
const cmsGuidanceLine = /^Current CMS guidance version: (\d+)\s*$/mu;
const guidanceLine = /^Current guidance version: (\d+)\s*$/mu;
const pinnedRef = /^(?:v\d+\.\d+\.\d+|[\da-f]{40}|[\da-f]{64})$/u;
const officialSource = "soundsystems/simple-changelogs";
const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
// Only local, already mounted storage is supported. Refuse network and device
// paths before lookup, including targets reached through known install links.
// Path inspection cannot certify a mount, a mapped drive or concurrent changes.
const remotePrefix = /^(?:[\\/]{2}|[\\/]\?\?[\\/])/u;
const localOnly = (path: string): string => {
  if (remotePrefix.test(path)) {
    throw new Error("Local paths required");
  }
  return path;
};
const checkedPath = (path: string, hops = 0): string => {
  if (hops >= 32) {
    throw new Error("Too many provider links");
  }
  const absolute = localOnly(resolve(localOnly(path)));
  const { root } = parse(absolute);
  const parts = absolute.slice(root.length).split(sep);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) {
      break;
    }
    if (info.isSymbolicLink()) {
      const target = localOnly(readlinkSync(current));
      return checkedPath(
        resolve(dirname(current), target, ...parts.slice(index + 1)),
        hops + 1
      );
    }
  }
  return absolute;
};
const localRealPath = (path: string): string =>
  localOnly(realpathSync(checkedPath(path)));
const entry = (path: string) => {
  const absolute = localOnly(resolve(localOnly(path)));
  const parent = checkedPath(dirname(absolute));
  return lstatSync(join(parent, basename(absolute)), { throwIfNoEntry: false });
};

const read = (path: string): Buffer => {
  const before = entry(path);
  if (!before?.isFile() || before.size > maxFileBytes) {
    throw new Error("Not a bounded regular file");
  }
  // O_RDONLY is zero; add the no-follow flag when the host supports it.
  const fd = openSync(path, constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.ino !== before.ino ||
      opened.dev !== before.dev ||
      opened.size !== before.size
    ) {
      throw new Error("File changed while opening");
    }
    const bytes = Buffer.alloc(opened.size);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, count);
      if (n === 0) {
        throw new Error("File changed while reading");
      }
      count += n;
    }
    const after = fstatSync(fd);
    if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs) {
      throw new Error("File changed while reading");
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
};
const jsonAt = (path: string): unknown =>
  JSON.parse(read(path).toString("utf8"));
const agentHomes = (): string[] => {
  const data = record(
    jsonAt(join(import.meta.dir, "..", "agents", "harnesses.json"))
  );
  const homes = [
    ...new Set(
      Object.values(record(data.harnesses)).flatMap((agent) => {
        const paths = record(agent).homeRoots;
        return Array.isArray(paths)
          ? paths.filter(
              (path): path is string =>
                typeof path === "string" && agentHomePattern.test(path)
            )
          : [];
      })
    ),
  ];
  if (homes.length > maxAgentHomes) {
    throw new Error("Too many bundled agent roots");
  }
  return homes;
};
// Only these two named, bounded regular files contribute to a partial identity.
// No Bun directory listing is used; extra files are intentionally unknown.
const metadataHash = (skill: Buffer, marker: Buffer): string =>
  createHash("sha256")
    .update(String(skill.length))
    .update("\0")
    .update(skill)
    .update(String(marker.length))
    .update("\0")
    .update(marker)
    .digest("hex");
const within = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return (
    rel !== "" &&
    !isAbsolute(rel) &&
    rel !== ".." &&
    !rel.startsWith("../") &&
    !rel.startsWith("..\\")
  );
};

interface Route {
  discovery: "directory" | "link-or-junction";
  path: string;
  scope: "global" | "invoked" | "repository";
}
interface Candidate {
  cmsGuidance: number | null;
  declaredRef: string | null;
  declaredTree: string | null;
  distribution: string | null;
  guidance: number | null;
  identity: "partial" | "unknown";
  metadataSha256: string | null;
  pin: string | null;
  realPath: string;
  routes: Route[];
  versionConflict: boolean;
  versionEvidence: "unknown";
  versionRef: null;
}
interface DoctorInput {
  home: string;
  invoked: string;
  providers?: readonly string[];
  repo: string;
}
const isLink = (path: string): boolean =>
  entry(path)?.isSymbolicLink() ?? false;
const readCmsGuidance = (
  skill: string,
  distribution: string | null,
  path: string,
  problems: string[]
): number | null => {
  const cmsVersion = Number(cmsGuidanceLine.exec(skill)?.[1]);
  const cmsGuidance =
    distribution === "web-cms" &&
    Number.isSafeInteger(cmsVersion) &&
    cmsVersion > 0
      ? cmsVersion
      : null;
  if (distribution === "web-cms" && cmsGuidance === null) {
    problems.push(`Combined provider CMS guidance not verifiable: ${path}`);
  }
  return cmsGuidance;
};
const candidateAt = (
  path: string,
  scope: Route["scope"],
  candidates: Map<string, Candidate>,
  problems: string[]
): void => {
  try {
    const metadata = entry(path);
    if (!(metadata?.isDirectory() || metadata?.isSymbolicLink())) {
      return;
    }
    // A named legacy install without a marker is evidence, not a valid owner.
    const recognizedName = basename(path).startsWith("simple-changelogs");
    if (!(recognizedName || entry(join(path, markerName)))) {
      return;
    }
    const realPath = localRealPath(path);
    const route: Route = {
      discovery:
        isLink(path) || resolve(path) !== realPath
          ? "link-or-junction"
          : "directory",
      path,
      scope,
    };
    const known = candidates.get(realPath);
    if (known) {
      known.routes.push(route);
      return;
    }
    const skillBytes = read(join(realPath, skillName));
    const skill = skillBytes.toString("utf8");
    const guidanceValue = Number(guidanceLine.exec(skill)?.[1]);
    const guidance =
      Number.isSafeInteger(guidanceValue) && guidanceValue > 0
        ? guidanceValue
        : null;
    let distribution: string | null = null;
    let markerBytes: Buffer | null = null;
    if (entry(join(realPath, markerName))) {
      markerBytes = read(join(realPath, markerName));
      const marker = record(JSON.parse(markerBytes.toString("utf8")));
      const name = marker.distribution;
      if (
        marker.provider === "simple-changelogs" &&
        marker.schemaVersion === 1 &&
        typeof name === "string" &&
        (ownerNames.has(name) || name === "shopify-theme") &&
        guidance !== null &&
        marker.guidanceVersion === guidance
      ) {
        distribution = name;
      }
    }
    if (distribution === null) {
      problems.push(`Unverified provider marker or guidance: ${path}`);
    }
    const cmsGuidance = readCmsGuidance(skill, distribution, path, problems);
    candidates.set(realPath, {
      cmsGuidance,
      declaredRef: null,
      declaredTree: null,
      distribution,
      guidance,
      identity: distribution ? "partial" : "unknown",
      metadataSha256:
        distribution && markerBytes
          ? metadataHash(skillBytes, markerBytes)
          : null,
      pin: declaredPin.exec(skill)?.[1] ?? null,
      realPath,
      routes: [route],
      versionConflict: false,
      versionEvidence: "unknown",
      versionRef: null,
    });
  } catch {
    problems.push(`Unable to inspect candidate: ${path}`);
  }
};
const probeRoot = (
  root: string,
  scope: Route["scope"],
  names: readonly string[],
  candidates: Map<string, Candidate>,
  problems: string[]
): void => {
  for (const name of names) {
    candidateAt(join(root, name), scope, candidates, problems);
  }
};
const isScope = (candidate: Candidate, scope: Route["scope"]): boolean =>
  candidate.routes.some((route) => route.scope === scope);

const installationLock = (home: string, problems: string[]) => {
  const path = join(home, ".agents", ".skill-lock.json");
  try {
    return entry(path) ? record(record(jsonAt(path)).skills) : {};
  } catch {
    problems.push("Unable to inspect shared installation lock");
    return {};
  }
};
const declaredNames = (
  skills: Record<string, unknown>,
  problems: string[]
): string[] => {
  const names: string[] = [];
  for (const name of Object.keys(skills)) {
    const lock = record(skills[name]);
    if (lock.source === officialSource && safeName.test(name)) {
      if (names.length === maxAliases) {
        problems.push("Too many declared Simple Changelogs lock aliases");
        return [];
      }
      names.push(name);
    }
  }
  return names;
};
const isDeclaredLock = (
  lock: Record<string, unknown>
): lock is {
  ref: string;
  skillFolderHash?: unknown;
  skillPath: string;
} =>
  lock.source === officialSource &&
  typeof lock.ref === "string" &&
  pinnedRef.test(lock.ref) &&
  typeof lock.skillPath === "string" &&
  skillPathPattern.test(lock.skillPath);
const localTree = (value: unknown): string | null =>
  typeof value === "string" && treePattern.test(value) ? value : null;
const packageNames = new Map([
  ["full", "simple-changelogs"],
  ["cms", "simple-changelogs-cms"],
  ["mobile", "simple-changelogs-mobile"],
  ["web", "simple-changelogs-web"],
  ["web-cms", "simple-changelogs-web-cms"],
  ["skill-repository", "simple-changelogs-skill-maintainer"],
  ["shopify-theme", "simple-changelogs-shopify"],
]);
const collectDeclarations = (
  home: string,
  candidate: Candidate,
  skills: Record<string, unknown>
) => {
  const refs = new Set<string>();
  const trees = new Set<string>();
  const name = packageNames.get(candidate.distribution ?? "");
  for (const route of candidate.routes) {
    if (
      route.scope !== "global" ||
      dirname(route.path) !== join(home, ".agents", "skills")
    ) {
      continue;
    }
    const lock = record(skills[basename(route.path)]);
    if (!isDeclaredLock(lock)) {
      continue;
    }
    if (!name || lock.skillPath !== `skills/${name}/SKILL.md`) {
      candidate.versionConflict = true;
      continue;
    }
    refs.add(lock.ref);
    const tree = localTree(lock.skillFolderHash);
    if (tree) {
      trees.add(tree);
    }
  }
  return { refs, trees };
};
const attachLockDeclarations = (
  home: string,
  candidates: Candidate[],
  skills: Record<string, unknown>,
  problems: string[]
): void => {
  for (const candidate of candidates) {
    const { refs, trees } = collectDeclarations(home, candidate, skills);
    if (candidate.versionConflict || refs.size > 1 || trees.size > 1) {
      candidate.versionConflict = true;
      problems.push(
        `Conflicting local installation declarations: ${candidate.realPath}`
      );
    } else {
      candidate.declaredRef = [...refs][0] ?? null;
      candidate.declaredTree = [...trees][0] ?? null;
    }
  }
};

const policyState = (repo: string) => {
  const normal = join(repo, ".simple-changelogs.json");
  const cms = join(repo, ".simple-changelogs-cms.json");
  try {
    const policy = entry(normal) ? validateRepoPolicy(jsonAt(normal)) : null;
    const cmsPolicy = entry(cms) ? validateCmsPolicy(jsonAt(cms)) : null;
    const invalid =
      (policy && !policy.value) || (cmsPolicy && !cmsPolicy.value);
    let state: "configured" | "absent" | "incomplete" =
      policy || cmsPolicy ? "configured" : "absent";
    if (policy?.value?.distribution === "web-cms" && !cmsPolicy?.value) {
      state = "incomplete";
    }
    const distribution =
      policy?.value?.distribution ??
      (cmsPolicy?.value && !policy ? "cms" : null);
    return {
      cms: Boolean(cmsPolicy?.value),
      distribution,
      savedCmsGuidance: cmsPolicy?.value?.guidance.version ?? null,
      savedGuidance:
        policy?.value?.guidance.version ??
        cmsPolicy?.value?.guidance.version ??
        null,
      state: invalid ? ("malformed" as const) : state,
    };
  } catch {
    return {
      cms: false,
      distribution: null,
      savedCmsGuidance: null,
      savedGuidance: null,
      state: "malformed" as const,
    };
  }
};

const hints = (repo: string, homes: string[]) =>
  [
    "AGENTS.md",
    ...homes.flatMap((home) => {
      const file = `${home.slice(1).toUpperCase()}.md`;
      return [file, join(home, file)];
    }),
  ].map((file) => {
    try {
      const path = join(repo, file);
      if (!entry(path)) {
        return { file, mention: false, state: "absent" };
      }
      if (localRealPath(dirname(path)) !== resolve(dirname(path))) {
        return { file, mention: false, state: "unreadable" };
      }
      const content = read(path).toString("utf8");
      return {
        file,
        mention: invocationMention.test(content),
        state: "read",
      };
    } catch {
      return { file, mention: false, state: "unreadable" };
    }
  });

const selectProvider = (
  policy: ReturnType<typeof policyState>,
  local: Candidate[],
  eligible: Candidate[],
  problems: string[],
  recommendations: string[]
): Candidate | null => {
  let selection: Candidate | null = null;
  const policyConflict =
    policy.cms &&
    policy.distribution !== "cms" &&
    policy.distribution !== "web-cms";
  const expected = policy.distribution ?? "full";
  const competingLocal = local.some(
    (item) => policy.state !== "absent" && item.distribution !== expected
  );
  if (
    problems.length > 0 ||
    policy.state === "malformed" ||
    policyConflict ||
    competingLocal
  ) {
    recommendations.push(
      "Resolve incomplete discovery or conflicting policy/provider evidence before any write."
    );
  } else if (policy.state === "incomplete") {
    recommendations.push(
      "Combined web-cms setup requires both valid policies; inspect the missing CMS setup before a write."
    );
  } else if (policy.state === "absent") {
    recommendations.push(
      "No saved policy. Choose one owner; run its setup inspection before the first write."
    );
  } else if (eligible.length === 1) {
    selection = eligible[0] ?? null;
  } else {
    recommendations.push(
      "No unique provider path. Confirm one project owner and actual loaded path before writing."
    );
  }

  return selection;
};

const probeExplicit = (
  repo: string,
  providers: readonly string[],
  candidates: Map<string, Candidate>,
  problems: string[]
): void => {
  if (providers.length > maxAliases) {
    problems.push("Too many explicit provider paths");
    return;
  }
  for (const provider of providers) {
    try {
      const path = resolve(repo, localOnly(provider));
      if (!(within(repo, path) && within(repo, localRealPath(path)))) {
        throw new Error("Provider is outside repository");
      }
      if (!entry(join(path, markerName))) {
        throw new Error("Explicit provider marker missing");
      }
      candidateAt(path, "repository", candidates, problems);
    } catch {
      problems.push(
        `Explicit provider unavailable or outside repository: ${provider}`
      );
    }
  }
};
export const inspectProviderHealth = ({
  repo,
  home,
  invoked,
  providers = [],
}: DoctorInput) => {
  localOnly(repo);
  localOnly(home);
  localOnly(invoked);
  const candidates = new Map<string, Candidate>();
  const problems: string[] = [];
  let homes: string[] = [];
  try {
    homes = agentHomes();
  } catch {
    problems.push("Unable to inspect bundled agent discovery metadata");
  }
  const roots = [
    ".agents/skills",
    ...homes.map((agentHome) => join(agentHome, "skills")),
  ];
  const locks = installationLock(home, problems);
  const aliases = declaredNames(locks, problems);
  const names = [...new Set([...knownNames, ...aliases])];
  for (const root of roots) {
    probeRoot(join(home, root), "global", names, candidates, problems);
    probeRoot(join(repo, root), "repository", knownNames, candidates, problems);
  }
  for (const root of ["skills", "agent/skills"]) {
    probeRoot(join(repo, root), "repository", knownNames, candidates, problems);
  }
  probeExplicit(repo, providers, candidates, problems);
  candidateAt(invoked, "invoked", candidates, problems);
  const inventory = [...candidates.values()].sort((a, b) =>
    a.realPath.localeCompare(b.realPath)
  );
  attachLockDeclarations(home, inventory, locks, problems);
  const policy = policyState(repo);
  const owners = inventory.filter(
    (item) => item.distribution && ownerNames.has(item.distribution)
  );
  const local = owners.filter((item) => isScope(item, "repository"));
  // A valid legacy Markdown policy without a distribution defaults to Full.
  // Global or invoked CMS availability is never a substitute for CMS policy.
  const expected = policy.distribution ?? "full";
  const matching = (items: Candidate[]) =>
    items.filter((item) => item.distribution === expected);
  const eligible =
    local.length > 0
      ? matching(local)
      : matching(
          owners.filter(
            (item) => isScope(item, "global") || isScope(item, "invoked")
          )
        );
  const recommendations: string[] = [];
  const selection = selectProvider(
    policy,
    local,
    eligible,
    problems,
    recommendations
  );

  const localOverrides = local.map((item) => {
    const global = owners.filter(
      (other) =>
        isScope(other, "global") &&
        other.distribution === item.distribution &&
        other.realPath !== item.realPath
    );
    const matchingMetadata = global.find(
      (other) =>
        other.metadataSha256 && other.metadataSha256 === item.metadataSha256
    );
    const older = global.find(
      (other) =>
        other.guidance !== null &&
        item.guidance !== null &&
        item.guidance < other.guidance
    );
    if (isScope(item, "global")) {
      return {
        path: item.realPath,
        reference: item.realPath,
        state: "shared-target",
      };
    }
    if (matchingMetadata) {
      return {
        path: item.realPath,
        reference: matchingMetadata.realPath,
        state: "matching-metadata-partial",
      };
    }
    if (item.pin) {
      return {
        path: item.realPath,
        reference: null,
        state: "declared-ancestry-review",
      };
    }
    if (older) {
      return {
        path: item.realPath,
        reference: older.realPath,
        state: "older-guidance-review-override",
      };
    }
    return {
      path: item.realPath,
      reference: null,
      state: "local-copy-provenance-unknown",
    };
  });
  if (localOverrides.some((item) => item.state !== "shared-target")) {
    recommendations.push(
      "Review local pins, intentional deltas and CI requirements. Keep forks; migrate only proven redundant copies after review."
    );
  }
  const invokedCandidate = inventory.find((item) => isScope(item, "invoked"));
  if (selection && invokedCandidate?.realPath !== selection.realPath) {
    recommendations.push(
      "Invoked doctor is not the expected owner. Verify the actual agent route before changelog writes."
    );
  }
  recommendations.push(
    "Only known names, bounded local lock aliases and explicit paths were probed. Custom providers or extra files may exist; verify the selected path and complete release files before updating."
  );
  if (
    selection?.guidance &&
    policy.savedGuidance &&
    selection.guidance !== policy.savedGuidance
  ) {
    recommendations.push(
      "Installed and saved guidance differ; review the setup checkpoint before writes."
    );
  }
  if (
    selection?.cmsGuidance &&
    policy.savedCmsGuidance &&
    selection.cmsGuidance !== policy.savedCmsGuidance
  ) {
    recommendations.push(
      "Installed and saved separate CMS guidance differ; review the CMS setup checkpoint."
    );
  }
  const invocationHints = hints(repo, homes);
  if (invocationHints.some((hint) => hint.mention)) {
    recommendations.push(
      "Static mention(s) observed; invocation is unverified. Check the explicit task rule."
    );
  } else {
    recommendations.push(
      "No Simple Changelogs mention observed in root agent instructions; review explicit task routing."
    );
  }
  return {
    discovery: "known-path-partial",
    inventory,
    invocationHints,
    invoked: invokedCandidate?.realPath ?? null,
    limits:
      "Known-path probes only; no directory enumeration. Inventory is partial. Local lock declarations and two-file metadata are not full-tree or version proof. Unknown custom providers and extra files cannot be ruled out. Pin text is ancestry only. Mentions are static hints, not invocation proof. Use local storage only, without network mounts or mapped drives. No network API or project/provider state writes. Bun may create its own transpiler cache; BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 disables it for this invocation. Full byte/mode verification is external.",
    localOverrides,
    policy,
    problems,
    recommendations,
    repository: repo,
    schemaVersion: 1,
    selection: selection
      ? {
          authority: "known-path-partial",
          cmsGuidance: selection.cmsGuidance,
          declaredRef: selection.declaredRef,
          distribution: selection.distribution,
          guidance: selection.guidance,
          path: selection.realPath,
          versionEvidence: selection.versionEvidence,
          versionRef: selection.versionRef,
        }
      : null,
    writes: [],
  };
};

const parseDoctorArgs = (args: string[]) => {
  let repo = ".";
  const providers: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i];
    const value = args[i + 1];
    if (option === "--repo" && value && !value.startsWith("--")) {
      repo = value;
    } else if (
      option === "--provider" &&
      value &&
      !value.startsWith("--") &&
      providers.length < maxAliases
    ) {
      providers.push(value);
    } else {
      throw new Error("Unknown or missing option");
    }
  }
  return { providers, repo };
};

if (import.meta.main) {
  try {
    const options = parseDoctorArgs(process.argv.slice(2));
    const result = inspectProviderHealth({
      home: localRealPath(homedir()),
      invoked: resolve(import.meta.dir, ".."),
      providers: options.providers,
      repo: localRealPath(options.repo),
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch {
    process.stderr.write(
      "Usage: doctor.ts [--repo PATH] [--provider REPO_PATH]. Inspection failed; no changes were made.\n"
    );
    process.exitCode = 2;
  }
}
