import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "bun";
import { selectableDistributions } from "../../../sync-distros.ts";
import { parseChangelog } from "../lib/changelog-parse.ts";

const skills = resolve(import.meta.dir, "../../../../skills");
const sha = "a".repeat(40);
const head =
  "## Unreleased\n\n- Catalog filters. <!-- simple-changelogs-id: filters -->\n";
const old =
  "## [1.0.0] - 2026-01-01\n\n- Earlier English note.\n\n[1.0.0]: https://example.test/releases/1.0.0\n";
const release = `# Changelog\n\n${head}\n${old}`;
const writeJson = (path: string, value: unknown) =>
  writeFile(path, JSON.stringify(value));

function run(distro: string, script: string, ...args: string[]) {
  return spawnSync({
    cmd: [process.execPath, join(skills, distro, "scripts", script), ...args],
    stderr: "pipe",
    stdout: "pipe",
  });
}

async function ledger(
  root: string,
  id: string,
  locale: string,
  entries: unknown
) {
  const dir = join(root, ".simple-changelogs-locales", id);
  await mkdir(dir, { recursive: true });
  await writeJson(join(dir, `${locale}.json`), { entries, schemaVersion: 1 });
}

async function policy(
  root: string,
  format: string,
  path: string,
  after?: string
) {
  await writeJson(join(root, ".simple-changelogs-locales.json"), {
    schemaVersion: 1,
    sourceLocale: "en",
    sources: [{ after, format, id: "notes", locales: ["es", "fr-CA"], path }],
  });
}

for (const distro of selectableDistributions) {
  test(`${distro} installed entrypoint plans, checks, and builds its own locale views`, async () => {
    const root = await mkdtemp(join(tmpdir(), "sc-locale-entrypoint-"));
    const disabled = run(distro, "localize.ts", "check", root);
    expect(JSON.parse(disabled.stdout.toString())).toMatchObject({
      enabled: false,
      ok: true,
    });

    if (distro === "simple-changelogs-shopify") {
      await policy(root, "shopify", "receipt.json");
      await writeJson(join(root, "receipt.json"), {
        internal: {
          git: sha,
          merchantDraft: ["Easier to find gear."],
          sensitive: "not exported",
        },
        receipt: {
          checkedAt: "2026-12-17T00:00:00Z",
          commit: sha,
          liveReads: 2,
          schema: "shopify-theme-v1",
          scope: "pinned-files-only",
          status: "verified-live",
          themeCheck: "passed",
        },
        status: "verified-live",
      });
    } else if (
      distro === "simple-changelogs-cms" ||
      distro === "simple-changelogs-web-cms"
    ) {
      await policy(root, "cms", "CMS_CHANGELOG.json");
      await writeJson(join(root, "CMS_CHANGELOG.json"), {
        entries: [
          {
            changes: ["Access is easier."],
            date: "2026-12-17",
            id: "access",
            kind: "release",
            summary: "Easier access",
            title: "Access",
          },
        ],
        schemaVersion: 1,
        title: "Operator updates",
      });
    } else {
      await policy(root, "markdown", "CHANGELOG.md", "1.0.0");
      await writeFile(join(root, "CHANGELOG.md"), release);
    }

    const pending = run(distro, "localize.ts", "check", root);
    expect(pending.exitCode).toBe(1);
    expect(pending.stdout.toString()).not.toContain("Catalog filters.");
    const plan = run(distro, "localize.ts", "plan", root);
    expect(plan.exitCode).toBe(0);
    const { work } = JSON.parse(plan.stdout.toString()) as {
      work: { id: string; locale: string; sourceHash: string; text: string }[];
    };
    expect(
      work.some(({ locale, text }) => locale === "es" && text.length > 0)
    ).toBe(true);
    expect(work.some(({ locale }) => locale === "fr-CA")).toBe(true);
    await Promise.all(
      ["es", "fr-CA"].map((locale) =>
        ledger(
          root,
          "notes",
          locale,
          Object.fromEntries(
            work
              .filter((entry) => entry.locale === locale)
              .map(({ id, sourceHash }) => [
                id,
                { by: "human", sourceHash, text: "Texto traducido" },
              ])
          )
        )
      )
    );
    expect(run(distro, "localize.ts", "check", root).exitCode).toBe(0);
    const render = run(distro, "localize.ts", "render", "notes", "es", root);
    expect(render.exitCode).toBe(0);
    const result = JSON.parse(render.stdout.toString());
    expect(result.releases[0].entries[0]).toMatchObject({
      fallback: false,
      text: "Texto traducido",
    });
    expect(render.stdout.toString()).not.toContain("sensitive");
    if (distro === "simple-changelogs-shopify") {
      expect(result.audience).toBe("private-merchant");
    }
    if (
      distro === "simple-changelogs-cms" ||
      distro === "simple-changelogs-web-cms"
    ) {
      expect(result.audience).toBe("operators");
      expect(result.releases[0].id).toBe("access");
      expect(result.releases[0].version).toBeUndefined();
    }
    if (result.format === "markdown") {
      const markdown = run(
        distro,
        "localize.ts",
        "render-markdown",
        "notes",
        "es",
        root
      );
      expect(markdown.exitCode).toBe(0);
      expect(markdown.stdout.toString()).toContain("## [1.0.0] - 2026-01-01");
      expect(markdown.stdout.toString()).not.toContain("simple-changelogs-id:");
      expect(markdown.stdout.toString()).toContain(
        "[1.0.0]: https://example.test/releases/1.0.0"
      );
    }
    if (result.releases[1]) {
      expect(result.releases[1].entries[0]).toMatchObject({
        fallback: true,
        id: null,
      });
    }
    expect(
      run(distro, "localize.ts", "render", "notes", "de", root).exitCode
    ).toBe(2);
  }, 20_000);
}

test("stable note identity survives editing and promotion without reusing stale human text", async () => {
  const distro = "simple-changelogs-web";
  const root = await mkdtemp(join(tmpdir(), "sc-locale-promotion-"));
  const path = join(root, "CHANGELOG.md");
  await policy(root, "markdown", "CHANGELOG.md", "1.0.0");
  await writeFile(path, release);
  const first = JSON.parse(
    run(distro, "localize.ts", "plan", root).stdout.toString()
  );
  await Promise.all(
    ["es", "fr-CA"].map((locale) =>
      ledger(root, "notes", locale, {
        filters: {
          by: "human",
          sourceHash: first.work[0].sourceHash,
          text: "Texto humano",
        },
      })
    )
  );
  const promoted = release.replace(
    head,
    "## 1.1.0 - 2026-12-17\n\n- Catalog filters. <!-- simple-changelogs-id: filters -->\n"
  );
  await writeFile(path, promoted);
  expect(run(distro, "localize.ts", "check", root).exitCode).toBe(0);
  await writeFile(
    path,
    promoted.replace("Catalog filters.", "Catalog filters and sorting.")
  );
  const plan = JSON.parse(
    run(distro, "localize.ts", "plan", root).stdout.toString()
  );
  expect(plan.work[0]).toMatchObject({
    id: "filters",
    release: "1.1.0",
    status: "stale-human",
  });
  expect(
    run(distro, "localize.ts", "render", "notes", "es", root).exitCode
  ).toBe(2);
  const query = run(
    distro,
    "query.ts",
    "check",
    "--repo",
    root,
    "--log",
    "customer"
  );
  expect(query.exitCode).toBe(1);
  expect(query.stdout.toString()).toContain("stale-human");
});

test("the marker does not affect curation hashes, and code examples remain inert", () => {
  const [entry] =
    parseChangelog(release, "CHANGELOG.md").releases[0]?.entries ?? [];
  const stripped = release.replace(
    " <!-- simple-changelogs-id: filters -->",
    ""
  );
  const [original] =
    parseChangelog(stripped, "CHANGELOG.md").releases[0]?.entries ?? [];
  expect(entry?.stableId).toBe("filters");
  expect(entry?.id).toBe(original?.id);
  expect(entry?.text).toBe(original?.text);
  const code = parseChangelog(
    release.replace(
      "<!-- simple-changelogs-id: filters -->",
      "`<!-- simple-changelogs-id: filters -->`"
    ),
    "CHANGELOG.md"
  );
  expect(code.releases[0]?.entries[0]?.stableId).toBeUndefined();
});

test("ordinary CMS validation gates only configured locales", async () => {
  const distro = "simple-changelogs-cms";
  const root = await mkdtemp(join(tmpdir(), "sc-cms-locales-"));
  const valid = resolve(
    import.meta.dir,
    "../../../simple-changelogs-cms/evals/fixtures/valid-repo"
  );
  await Promise.all(
    [".simple-changelogs-cms.json", "CMS_CHANGELOG.json"].map((file) =>
      copyFile(join(valid, file), join(root, file))
    )
  );
  expect(run(distro, "validate.ts", root).exitCode).toBe(0);
  await policy(root, "cms", "CMS_CHANGELOG.json");
  const gated = run(distro, "validate.ts", root);
  expect(gated.exitCode).toBe(1);
  expect(gated.stderr.toString()).toContain("notes/es:");
  expect(gated.stderr.toString()).toContain("notes/fr-CA:");
});

test("duplicate IDs and escaping policy paths refuse rather than guessing", async () => {
  const distro = "simple-changelogs-mobile";
  const root = await mkdtemp(join(tmpdir(), "sc-locale-invalid-"));
  await policy(root, "markdown", "../CHANGELOG.md");
  expect(run(distro, "localize.ts", "check", root).exitCode).toBe(2);
  await policy(root, "markdown", "CHANGELOG.md");
  await writeFile(
    join(root, "CHANGELOG.md"),
    release.replace(
      head,
      `${head}- Other. <!-- simple-changelogs-id: filters -->\n`
    )
  );
  const duplicate = run(distro, "localize.ts", "check", root);
  expect(duplicate.exitCode).toBe(2);
  expect(duplicate.stderr.toString()).toContain("Duplicate stable note ID");
});

test("unchanged CMS list text keeps its translations when reordered", async () => {
  const distro = "simple-changelogs-web-cms";
  const root = await mkdtemp(join(tmpdir(), "sc-cms-locales-order-"));
  await policy(root, "cms", "CMS_CHANGELOG.json");
  const history = {
    entries: [
      {
        changes: ["First change.", "Second change."],
        date: "2026-12-17",
        id: "access",
        kind: "release",
        summary: "Easier access",
        title: "Access",
      },
    ],
    schemaVersion: 1,
    title: "Operator updates",
  };
  const historyPath = join(root, "CMS_CHANGELOG.json");
  await writeJson(historyPath, history);
  const plan = JSON.parse(
    run(distro, "localize.ts", "plan", root).stdout.toString()
  ) as {
    work: { id: string; locale: string; sourceHash: string; text: string }[];
  };
  await Promise.all(
    ["es", "fr-CA"].map((locale) =>
      ledger(
        root,
        "notes",
        locale,
        Object.fromEntries(
          plan.work
            .filter((entry) => entry.locale === locale)
            .map(({ id, sourceHash, text }) => [
              id,
              { by: "human", sourceHash, text: `Translated ${text}` },
            ])
        )
      )
    )
  );
  history.entries.reverse();
  for (const entry of history.entries) {
    entry.changes.reverse();
  }
  await writeJson(historyPath, history);
  expect(run(distro, "localize.ts", "check", root).exitCode).toBe(0);
  const rendered = JSON.parse(
    run(distro, "localize.ts", "render", "notes", "es", root).stdout.toString()
  );
  expect(
    rendered.releases[0].entries
      .slice(2)
      .map((item: { text: string }) => item.text)
  ).toEqual(["Translated Second change.", "Translated First change."]);
});

test("retains canonical release prose, multiline definitions and titles in both views", async () => {
  const root = await mkdtemp(join(tmpdir(), "sc-locale-markdown-fidelity-"));
  await policy(root, "markdown", "CHANGELOG.md", "1.0.0");
  const original = [
    "# Changelog",
    "",
    "## Unreleased",
    "",
    "Use the current installation path before upgrading.",
    "",
    '- Read [the manual](https://example.test/manual "Manual") and [the guide][guide], [inline][inline], [split][split]. <!-- simple-changelogs-id: filters -->',
    "",
    "## [1.0.0] - 2026-01-01",
    "",
    "This older release includes a migration note.",
    "",
    "- Earlier English note.",
    "",
    "[guide]:",
    "  https://example.test/release-guide",
    '  "Release guide',
    'continued here"',
    '[inline]: https://example.test/inline "Inline title',
    '  continued here"',
    "[split]:",
    '  https://example.test/split "Split title',
    '  continued here"',
    "[1.0.0]:",
    "  https://example.test/1.0.0",
    '  "Version 1.0.0"',
    "",
  ].join("\n");
  await writeFile(join(root, "CHANGELOG.md"), original);
  const distro = "simple-changelogs-web";
  const plan = JSON.parse(
    run(distro, "localize.ts", "plan", root).stdout.toString()
  ) as {
    work: Array<{ locale: string; sourceHash: string }>;
  };
  await Promise.all(
    plan.work.map(({ locale, sourceHash }) =>
      ledger(root, "notes", locale, {
        filters: {
          by: "human",
          sourceHash,
          text: '- Lea [el manual](https://example.test/manual "Manual") y [la guía][guide], [en línea][inline], [dividido][split].',
        },
      })
    )
  );
  expect(run(distro, "localize.ts", "check", root).exitCode).toBe(0);
  const rendered = run(distro, "localize.ts", "render", "notes", "es", root);
  expect(rendered.exitCode).toBe(0);
  const json = JSON.parse(rendered.stdout.toString());
  expect(json.releases[0].canonicalBlocks).toContainEqual({
    beforeEntry: 0,
    text: "Use the current installation path before upgrading.",
  });
  expect(json.releases[1].canonicalBlocks[0].text).toContain(
    "This older release includes a migration note."
  );
  expect(json.links).toContain(
    '[guide]:\n  https://example.test/release-guide\n  "Release guide\ncontinued here"'
  );
  expect(json.links).toContain(
    '[inline]: https://example.test/inline "Inline title\n  continued here"'
  );
  expect(json.links).toContain(
    '[split]:\n  https://example.test/split "Split title\n  continued here"'
  );
  const markdown = run(
    distro,
    "localize.ts",
    "render-markdown",
    "notes",
    "es",
    root
  );
  expect(markdown.exitCode).toBe(0);
  expect(markdown.stdout.toString()).toBe(`${json.markdown.trimEnd()}\n`);
  expect(json.markdown).toContain(
    "This older release includes a migration note."
  );
  expect(json.markdown).toContain(
    '[1.0.0]:\n  https://example.test/1.0.0\n  "Version 1.0.0"'
  );
  expect(json.markdown).not.toContain("simple-changelogs-id:");
});

test("a matching English hash is not proof that localized Markdown is structurally valid", async () => {
  const root = await mkdtemp(join(tmpdir(), "sc-locale-markdown-refuse-"));
  await policy(root, "markdown", "CHANGELOG.md");
  await writeFile(
    join(root, "CHANGELOG.md"),
    "## Unreleased\n\n- Read [the guide](https://example.test/canonical). <!-- simple-changelogs-id: one -->\n"
  );
  const distro = "simple-changelogs";
  const plan = JSON.parse(
    run(distro, "localize.ts", "plan", root).stdout.toString()
  ) as {
    work: Array<{ sourceHash: string }>;
  };
  const [first] = plan.work;
  if (!first) {
    throw new Error("Fixture did not produce a localization entry");
  }
  const localeDirectory = join(root, ".simple-changelogs-locales", "notes");
  await mkdir(localeDirectory, { recursive: true });
  for (const text of [
    "- Lea la guía.",
    "- Lea [la guía](https://example.test/other).",
    "- Lea [la guía](https://example.test/canonical).\n\n## Additional heading",
  ]) {
    writeFileSync(
      join(localeDirectory, "es.json"),
      JSON.stringify({
        entries: { one: { by: "human", sourceHash: first.sourceHash, text } },
        schemaVersion: 1,
      })
    );
    const check = run(distro, "localize.ts", "check", root);
    expect(check.exitCode).toBe(1);
    expect(check.stdout.toString()).toContain(
      "translation must preserve Markdown structure and link destinations"
    );
    const localized = run(
      distro,
      "localize.ts",
      "render-markdown",
      "notes",
      "es",
      root
    );
    expect(localized.exitCode).toBe(2);
    expect(localized.stdout.toString()).toBe("");
  }
});
