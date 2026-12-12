import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const skillRoots = () => [
  ".agents/skills",
  ...Object.values(
    (
      JSON.parse(
        readFileSync(
          join(import.meta.dir, "../../agents/harnesses.json"),
          "utf8"
        )
      ) as { harnesses: Record<string, { homeRoots: string[] }> }
    ).harnesses
  ).flatMap((agent) => agent.homeRoots.map((root) => join(root, "skills"))),
];

// Discovery never executes a repository script. Display the path before the
// owner chooses a trusted installation to run. A CLI outside the usual roots
// (for example npm) is also accepted when the activating runtime binds itself.
export const findSimpleChanges = (repositoryRoot: string): string | null => {
  const installedRoots = skillRoots();
  const roots =
    process.env.SIMPLE_CHANGES_SKILL_ROOTS?.split(delimiter).filter(Boolean) ??
    installedRoots.map((root) => resolve(homedir(), root));
  const candidates = [
    ...roots,
    ...["skills", ...installedRoots].map((root) =>
      resolve(repositoryRoot, root)
    ),
  ].map((root) => join(root, "simple-changes", "scripts", "simple-changes.ts"));
  return candidates.find(compatibleChanges) ?? null;
};

const compatibleChanges = (path: string): boolean =>
  existsSync(path) &&
  existsSync(join(dirname(path), "lib", "full-self-drive.ts")) &&
  existsSync(join(dirname(path), "..", "SKILL.md"));

export interface FullSelfDrive {
  automaticVersion: boolean;
  message: string;
  status: "enabled" | "off" | "unavailable";
}

const off: FullSelfDrive = {
  automaticVersion: false,
  message: "Full Self-Drive is off.",
  status: "off",
};
const repair: FullSelfDrive = {
  automaticVersion: false,
  message:
    "Full Self-Drive unavailable. Verify both installations and run simple-changes setup --full-self-drive again.",
  status: "unavailable",
};

const NEWLINE = /[\r\n]+$/u;
const gitPath = (root: string, args: string[]): string =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
  }).replace(NEWLINE, "");

// One private owner-controlled switch, not a project file. Usage is a default
// only for approved releases; an explicit policy or version request wins.
export const inspectFullSelfDrive = (repositoryRoot: string): FullSelfDrive => {
  let directory: string;
  try {
    directory = gitPath(repositoryRoot, [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]);
  } catch {
    return off;
  }
  if (!directory) {
    return off;
  }
  const state = join(directory, "simple-changes");
  const path = join(state, "full-self-drive.json");
  try {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) {
      return off;
    }
    if (
      !(entry.isFile() && lstatSync(state).isDirectory()) ||
      (process.platform !== "win32" && entry.mode % 64 !== 0)
    ) {
      return repair;
    }
    const marker = JSON.parse(readFileSync(path, "utf8"));
    const [first] = gitPath(repositoryRoot, [
      "worktree",
      "list",
      "--porcelain",
      "-z",
    ]).split("\0");
    if (
      !(
        first?.startsWith("worktree ") &&
        marker.schemaVersion === 1 &&
        marker.preset === "full-self-drive" &&
        marker.repository === realpathSync(first.slice(9)) &&
        marker.enabled === true &&
        typeof marker.simpleChanges === "string" &&
        compatibleChanges(marker.simpleChanges) &&
        typeof marker.simpleChangelogs === "string" &&
        realpathSync(marker.simpleChangelogs) ===
          realpathSync(join(import.meta.dir, "..", "setup.ts")) &&
        existsSync(join(dirname(marker.simpleChangelogs), "handoff.ts"))
      )
    ) {
      return repair;
    }
    return {
      automaticVersion: true,
      message:
        "Full Self-Drive: use automatic versioning for approved releases unless policy or explicit direction says otherwise.",
      status: "enabled",
    };
  } catch {
    return repair;
  }
};
