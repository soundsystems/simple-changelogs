import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "bun";
import {
  productVersionDistributions,
  selectableDistributions,
} from "../../../sync-distros.ts";

const root = join(import.meta.dir, "../../../..");
const prompt = "**How should updates look?**";
const disclaimer = "Preview only. Nothing on your site or app has changed.";
const headings = /\*\*(?:Search|Lists)\*\*/u;
const whitespace = /\s+/gu;
const notes = [
  "Save a search.",
  "Reopen a saved search.",
  "Share a list.",
  "Copy a list link.",
];
const listNotes = (sample: string) =>
  sample
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- ") && !line.startsWith("- **"))
    .map((line) => line.slice(2));
const read = (skill: string, path: string) =>
  readFile(join(root, "skills", skill, path), "utf8");

describe("reader layout onboarding", () => {
  for (const skill of selectableDistributions) {
    test(`${skill}: compare the same notes only in reader-facing workflows`, async () => {
      const [router, onboarding, updates] = await Promise.all([
        read(skill, "SKILL.md"),
        read(skill, "references/onboarding.md"),
        read(skill, "references/guidance-updates.md"),
      ]);
      const enabled = productVersionDistributions.includes(skill);
      expect(onboarding.split(prompt)).toHaveLength(enabled ? 2 : 1);
      expect(updates.split("## Guidance 29")[1]).toContain(
        enabled ? "No backfill." : "No workflow changes."
      );
      if (!enabled) {
        expect(onboarding).not.toContain("**Grouped by feature**");
        return;
      }
      expect(router).toContain("references/onboarding.md");
      expect(onboarding).toContain("references/surface-design.md");
      const plain = onboarding.replaceAll(whitespace, " ");
      expect(plain).toContain(
        "Only for an authorized reader-facing page, in-app feed or overlay"
      );
      expect(plain).toContain(
        "once in **Customize**, **Change something** or on request"
      );
      expect(plain).toContain(
        "Skip read-only work, recommended setup, store-only copy and internal history"
      );
      expect(plain).toContain(
        "Keep current rendering unless explicitly changed"
      );
      expect(plain).toContain(
        "Simple to `flat` and Grouped to `product-areas`"
      );
      const choice = onboarding.slice(
        onboarding.indexOf(prompt),
        onboarding.indexOf("Omit Keep")
      );
      const [keep, paired = ""] = choice.split("**Simple list**");
      expect(keep).toContain("**Keep what you have**");
      const [simple = "", grouped = ""] = paired.split(
        "**Grouped by feature**"
      );
      expect(listNotes(simple)).toEqual(notes);
      const [intro, search = "", lists = ""] = grouped.split(headings);
      expect(intro).toContain("small icon");
      expect(listNotes(search)).toEqual(notes.slice(0, 2));
      expect(listNotes(lists)).toEqual(notes.slice(2));
      const surface = (
        await read(skill, "references/surface-design.md")
      ).replaceAll(whitespace, " ");
      expect(surface).toContain(disclaimer);
      expect(surface).toContain("references/onboarding.md");
      expect(surface).toContain("Never require an image");
      expect(surface).toContain("No paid jobs without approval");
      expect(surface).toContain(
        "never send sensitive, unpublished or customer data"
      );
      expect(surface).toContain("never per bullet");
      expect(surface).toContain("Hide icons from assistive technology");
      expect(surface).toContain("a flat list with no group layer");
      expect(surface).toContain(
        "deep-link targets, publishing and dismissal behavior"
      );
    });
  }
  test("the bundled web helper accepts either existing choice without writing preview state", () => {
    const repo = join(
      root,
      "tooling/simple-changelogs/evals/fixtures/surface-established-system"
    );
    for (const grouping of ["flat", "product-areas"]) {
      const result = spawnSync({
        cmd: [
          process.execPath,
          join(root, "skills/simple-changelogs-web/scripts/setup.ts"),
          "apply",
          "--repo",
          repo,
          "--setup-style",
          "customized",
          "--release-note-grouping",
          grouping,
          "--scope",
          "run-only",
          "--confirm",
          "--json",
        ],
        env: { SIMPLE_CHANGELOGS_CONFIG_DIR: join(repo, ".test-config") },
        stderr: "pipe",
        stdout: "pipe",
      });
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout.toString())).toMatchObject({
        selection: { releaseNoteGrouping: grouping },
        status: "run-only",
        writes: [],
      });
    }
  });
});
