import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findSimpleChanges,
  inspectFullSelfDrive,
} from "../lib/full-self-drive.ts";

test("FSD is opt-in, clone-bound and unavailable when either runtime is missing", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "changelogs-fsd-")));
  const previous = process.env.SIMPLE_CHANGES_SKILL_ROOTS;
  try {
    process.env.SIMPLE_CHANGES_SKILL_ROOTS = "";
    execFileSync("git", ["init", "-q", repo]);
    expect(findSimpleChanges(repo)).toBeNull();
    expect(inspectFullSelfDrive(repo).status).toBe("off");
    const root = join(repo, "skills/simple-changes");
    mkdirSync(join(root, "scripts/lib"), { recursive: true });
    const cli = join(root, "scripts/simple-changes.ts");
    const sibling = join(root, "scripts/lib/full-self-drive.ts");
    for (const file of [cli, sibling, join(root, "SKILL.md")]) {
      writeFileSync(file, "");
    }
    expect(findSimpleChanges(repo)).toBe(cli);
    mkdirSync(join(repo, ".git/simple-changes"));
    const path = join(repo, ".git/simple-changes/full-self-drive.json");
    const save = (repository: string) =>
      writeFileSync(
        path,
        JSON.stringify({
          enabled: true,
          preset: "full-self-drive",
          repository,
          schemaVersion: 1,
          simpleChangelogs: join(import.meta.dir, "../setup.ts"),
          simpleChanges: cli,
        }),
        { mode: 0o600 }
      );
    save("elsewhere");
    expect(inspectFullSelfDrive(repo).status).toBe("unavailable");
    save(repo);
    expect(inspectFullSelfDrive(repo).automaticVersion).toBe(true);
    if (process.platform !== "win32") {
      chmodSync(path, 0o644);
      expect(inspectFullSelfDrive(repo).automaticVersion).toBe(false);
      chmodSync(path, 0o600);
    }
    rmSync(sibling);
    expect(inspectFullSelfDrive(repo).status).toBe("unavailable");
  } finally {
    if (previous === undefined) {
      delete process.env.SIMPLE_CHANGES_SKILL_ROOTS;
    } else {
      process.env.SIMPLE_CHANGES_SKILL_ROOTS = previous;
    }
    rmSync(repo, { force: true, recursive: true });
  }
});
