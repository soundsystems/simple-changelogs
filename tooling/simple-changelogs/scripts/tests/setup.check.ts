import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "bun";
import { digestCanonicalJson } from "../handoff.ts";
import {
  applySetup,
  guidanceBackfillRecommendationFor,
  inspectRepository,
  parseCli,
  parseGuidanceUpdateChanges,
  resolveGlobalPreferencesPath,
  validateGlobalPreferences,
} from "../setup.ts";

const temporaryPaths: string[] = [];
const topologyConfirmationPattern = /confirmation\s+instead of showing every/u;
const compactReceiptChoicesPattern =
  /\*\*Confirm\*\*, \*\*Show details\*\*, or \*\*Change\s+something\*\*/u;
const releaseNotesAudienceQuestionPattern = /Who should see Release\s+Notes\?/u;
const accountPermissionsClarificationPattern = /not\s+account permissions/u;
const hiddenAuthorityExpansionPattern =
  /hidden detail can never\s+expand its scope/u;

const temporaryDirectory = async (label: string): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), `simple-changelogs-${label}-`));
  temporaryPaths.push(path);
  return path;
};

const fixture = async (): Promise<{ config: string; repo: string }> => ({
  config: await temporaryDirectory("config"),
  repo: await temporaryDirectory("repo"),
});

const readJson = async (path: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;

const writeJson = async (path: string, value: unknown): Promise<void> => {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

type JsonSchema = Record<string, unknown>;

const isSchemaRecord = (value: unknown): value is JsonSchema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Minimal structural evaluator for the vendored consumer capabilities
// schema. It interprets exactly the constructs that schema uses: const,
// enum, type, required, properties, additionalProperties, items, minItems,
// uniqueItems, pattern, minLength, and minimum.
const objectViolations = (
  schema: JsonSchema,
  value: unknown,
  path: string
): string[] => {
  if (!isSchemaRecord(value)) {
    return [`${path} must be an object`];
  }
  const violations: string[] = [];
  const properties = isSchemaRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (typeof key === "string" && !Object.hasOwn(value, key)) {
      violations.push(`${path}.${key} is required`);
    }
  }
  for (const [key, item] of Object.entries(value)) {
    const propertySchema = properties[key];
    if (isSchemaRecord(propertySchema)) {
      violations.push(
        ...schemaViolations(propertySchema, item, `${path}.${key}`)
      );
    } else if (schema.additionalProperties === false) {
      violations.push(`${path}.${key} is not allowed`);
    }
  }
  return violations;
};

const arrayViolations = (
  schema: JsonSchema,
  value: unknown,
  path: string
): string[] => {
  if (!Array.isArray(value)) {
    return [`${path} must be an array`];
  }
  const violations: string[] = [];
  if (typeof schema.minItems === "number" && value.length < schema.minItems) {
    violations.push(`${path} needs at least ${schema.minItems} items`);
  }
  const fingerprints = new Set(value.map((item) => JSON.stringify(item)));
  if (schema.uniqueItems === true && fingerprints.size !== value.length) {
    violations.push(`${path} must contain unique items`);
  }
  if (isSchemaRecord(schema.items)) {
    for (const [index, item] of value.entries()) {
      violations.push(
        ...schemaViolations(schema.items, item, `${path}[${index}]`)
      );
    }
  }
  return violations;
};

const stringViolations = (
  schema: JsonSchema,
  value: unknown,
  path: string
): string[] => {
  if (typeof value !== "string") {
    return [`${path} must be a string`];
  }
  const violations: string[] = [];
  if (typeof schema.minLength === "number" && value.length < schema.minLength) {
    violations.push(`${path} is shorter than ${schema.minLength}`);
  }
  if (
    typeof schema.pattern === "string" &&
    !new RegExp(schema.pattern, "u").test(value)
  ) {
    violations.push(`${path} does not match ${schema.pattern}`);
  }
  return violations;
};

const integerViolations = (
  schema: JsonSchema,
  value: unknown,
  path: string
): string[] => {
  if (!(typeof value === "number" && Number.isInteger(value))) {
    return [`${path} must be an integer`];
  }
  if (typeof schema.minimum === "number" && value < schema.minimum) {
    return [`${path} is below ${schema.minimum}`];
  }
  return [];
};

const TYPE_VALIDATORS: Record<
  string,
  (schema: JsonSchema, value: unknown, path: string) => string[]
> = {
  array: arrayViolations,
  integer: integerViolations,
  object: objectViolations,
  string: stringViolations,
};

const schemaViolations = (
  schema: JsonSchema,
  value: unknown,
  path = "$"
): string[] => {
  const violations: string[] = [];
  if ("const" in schema && value !== schema.const) {
    violations.push(`${path} must equal ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    violations.push(`${path} must be one of ${JSON.stringify(schema.enum)}`);
  }
  const typeValidator =
    typeof schema.type === "string" ? TYPE_VALIDATORS[schema.type] : undefined;
  if (typeValidator) {
    violations.push(...typeValidator(schema, value, path));
  }
  return violations;
};

const recommendedOptions = (repo: string, configDirectory: string) => ({
  backfillStatus: "not-applicable" as const,
  configDirectory,
  confirm: true,
  distribution: "web" as const,
  repo,
  scope: "repository" as const,
});

afterEach(async () => {
  await Promise.all(
    temporaryPaths
      .splice(0)
      .map((path) => rm(path, { force: true, recursive: true }))
  );
});

describe("setup inspection", () => {
  test("classifies intervening guidance metadata and keeps the strongest backfill recommendation", () => {
    const changes = parseGuidanceUpdateChanges(
      [
        '<!-- simple-changelogs-guidance-update version="2" kinds="maintenance" backfill="not-needed" summary="Quiet maintenance." -->',
        '<!-- simple-changelogs-guidance-update version="3" kinds="capability,onboarding" backfill="optional" summary="New setup choice." -->',
        '<!-- simple-changelogs-guidance-update version="4" kinds="behavior" backfill="recommended" summary="Historical wording can improve." -->',
      ].join("\n"),
      1,
      4
    );

    expect(changes.map((change) => change.version)).toEqual([2, 3, 4]);
    expect(changes[1]?.kinds).toEqual(["capability", "onboarding"]);
    expect(guidanceBackfillRecommendationFor(changes)).toBe("recommended");
  });

  test("layout guidance preserves an existing flat layout without a new question or backfill", async () => {
    const { config, repo } = await fixture();
    const path = join(repo, ".simple-changelogs.json");
    await writeJson(path, {
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "completed", version: 28 },
      newReleaseNoteSurfaces: "ask",
      releaseNoteGrouping: "flat",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });
    const before = await readFile(path, "utf8");
    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });
    expect(inspection.guidanceUpdate).toMatchObject({
      backfillRecommendation: "not-needed",
      currentVersion: 33,
      questions: ["authoring-models"],
      recordedVersion: 28,
      userPrompt: null,
    });
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test("guidance 30 through 33 explain localization, consent and Doctor without changing guidance-29 policy", async () => {
    const { config, repo } = await fixture();
    const path = join(repo, ".simple-changelogs.json");
    await writeJson(path, {
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "completed", version: 29 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });
    const before = await readFile(path, "utf8");
    const names = await readdir(repo);
    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });
    expect(inspection.guidanceUpdate).toMatchObject({
      backfillRecommendation: "not-needed",
      currentVersion: 33,
      questions: ["authoring-models"],
      recordedVersion: 29,
      userPrompt: null,
    });
    expect(inspection.guidanceUpdate?.changes).toEqual([
      {
        backfillRecommendation: "not-needed",
        kinds: ["capability"],
        summary:
          "Optional localization reuses current translations and flags stale copy. No backfill.",
        version: 30,
      },
      {
        backfillRecommendation: "not-needed",
        kinds: ["behavior"],
        summary:
          "Setup requires explicit consent. Gap reports omit commit subjects.",
        version: 31,
      },
      {
        backfillRecommendation: "not-needed",
        kinds: ["capability"],
        summary:
          "Doctor checks local copies and guidance without changing them.",
        version: 32,
      },
      {
        backfillRecommendation: "not-needed",
        kinds: ["maintenance"],
        summary: "No workflow changes for this distribution.",
        version: 33,
      },
    ]);
    expect(inspection.writes).toEqual([]);
    expect(await readFile(path, "utf8")).toBe(before);
    expect(await readdir(repo)).toEqual(names);
    expect(await readdir(config)).toEqual([]);
  });

  test("surfaces a material installed update and records its no-backfill disposition once", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs.json"), {
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "completed", version: 15 },
      newReleaseNoteSurfaces: "ask",
      publicVersioning: {
        major: "ask",
        minor: "ask",
        patch: "ask",
        suggestWhenAsking: true,
      },
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });

    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });

    expect(inspection.guidanceUpdate).toMatchObject({
      actions: ["walkthrough", "continue", "view-release-notes"],
      backfillRecommendation: "optional",
      currentVersion: 33,
      headline: "Simple Changelogs has recently been updated.",
      // No authoring sidecar exists yet, so the models question rides along.
      questions: ["release-tags", "emphasize-ui-terms", "authoring-models"],
      recordedVersion: 15,
      releaseNotesPath: "references/guidance-updates.md",
      summaryBullets: [
        "Setup requires explicit consent. Gap reports omit commit subjects.",
        "Doctor checks local copies and guidance without changing them.",
        "No workflow changes for this distribution.",
      ],
      userPrompt:
        "Would you like to preview the affected released history and run a backfill, defer it, or skip it?",
      walkthroughQuestion:
        "Would you like me to walk you through what changed before I continue?",
    });
    expect(inspection.guidanceUpdate?.changes[0]).toMatchObject({
      kinds: ["capability", "behavior", "onboarding"],
      version: 16,
    });
    expect(inspection.guidanceUpdate?.changes[1]).toMatchObject({
      kinds: ["behavior", "onboarding"],
      version: 17,
    });
    expect(inspection.guidanceUpdate?.changes[2]).toMatchObject({
      kinds: ["behavior", "onboarding"],
      version: 18,
    });
    expect(inspection.guidanceUpdate?.changes[3]).toMatchObject({
      kinds: ["capability", "onboarding"],
      version: 19,
    });
    expect(inspection.guidanceUpdate?.changes[4]).toMatchObject({
      backfillRecommendation: "optional",
      kinds: ["behavior"],
      version: 20,
    });
    expect(inspection.guidanceUpdate?.changes[5]).toMatchObject({
      backfillRecommendation: "not-needed",
      kinds: ["behavior"],
      version: 21,
    });

    const rejected = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      guidanceBackfill: "completed",
      repo,
    });
    expect(rejected.status).toBe("blocked");

    const recorded = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      guidanceBackfill: "not-applicable",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));
    const after = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });

    expect(recorded.status).toBe("configured");
    expect(recorded.guidanceUpdate).toBeNull();
    expect(policy.guidance).toEqual({
      backfillStatus: "not-applicable",
      version: 33,
    });
    expect(Object.hasOwn(policy, "releaseTags")).toBe(false);
    expect(after.guidanceUpdate).toBeNull();
  });

  test("reports closed read-only capabilities and the safe missing-field version policy", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs.json"), {
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "completed", version: 13 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "read",
    });

    expect(result.publicVersioning).toEqual({
      effective: {
        major: "ask",
        minor: "ask",
        patch: "ask",
        suggestWhenAsking: true,
      },
      recommended: {
        major: "ask",
        minor: "ask",
        patch: "ask",
        suggestWhenAsking: true,
      },
      selected: null,
      source: "missing-field-default",
      stored: null,
    });
    expect(result.capabilities?.features).toEqual([
      "public-version-policy",
      "classify-prepare-verify",
      "multi-train-receipts",
      "guidance-update-notices",
    ]);
    const setupResultSchema = JSON.parse(
      await readFile(
        join(import.meta.dir, "../../evals/schemas/setup-result.schema.json"),
        "utf8"
      )
    ) as {
      $defs: {
        capabilities: {
          properties: { features: { anyOf: Array<{ const: string[] }> } };
        };
      };
    };
    expect(
      setupResultSchema.$defs.capabilities.properties.features.anyOf.map(
        (option) => option.const
      )
    ).toContainEqual(result.capabilities?.features ?? []);
    const requestSchema = JSON.parse(
      await readFile(
        join(
          import.meta.dir,
          "../../evals/schemas/changelog-request.schema.json"
        ),
        "utf8"
      )
    ) as unknown;
    const receiptSchema = JSON.parse(
      await readFile(
        join(
          import.meta.dir,
          "../../evals/schemas/changelog-receipt.schema.json"
        ),
        "utf8"
      )
    ) as unknown;
    expect(result.capabilities?.schemaDigests).toEqual({
      changelogReceipt: digestCanonicalJson(receiptSchema),
      changelogRequest: digestCanonicalJson(requestSchema),
    });
    expect(result.onboardingContribution).toBeNull();
    expect(result.writes).toEqual([]);
  });

  test("advertises the entry-only handoff for the CMS distribution", async () => {
    const { config, repo } = await fixture();
    const result = await inspectRepository({
      configDirectory: config,
      distribution: "cms",
      repo,
      taskMode: "read",
    });
    const capabilitiesSchema = JSON.parse(
      await readFile(
        join(
          import.meta.dir,
          "../../evals/schemas/changelog-capabilities.schema.json"
        ),
        "utf8"
      )
    ) as Record<string, unknown>;
    const full = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
      taskMode: "read",
    });

    expect(result.capabilities).toMatchObject({
      distribution: "cms",
      features: ["classify-prepare-verify", "guidance-update-notices"],
      provider: "simple-changelogs",
      receiptVersions: [2],
      requestVersions: [1],
      schemaVersion: 1,
    });
    expect(result.capabilities?.schemaDigests).toEqual(
      full.capabilities?.schemaDigests
    );
    expect(schemaViolations(capabilitiesSchema, result.capabilities)).toEqual(
      []
    );
  });

  test("reports capabilities that satisfy the vendored consumer capabilities schema", async () => {
    const { config, repo } = await fixture();
    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "read",
    });
    const capabilitiesSchema = JSON.parse(
      await readFile(
        join(
          import.meta.dir,
          "../../evals/schemas/changelog-capabilities.schema.json"
        ),
        "utf8"
      )
    ) as Record<string, unknown>;

    expect(result.capabilities).not.toBeNull();
    expect(schemaViolations(capabilitiesSchema, result.capabilities)).toEqual(
      []
    );
    expect(
      schemaViolations(capabilitiesSchema, {
        ...result.capabilities,
        unknownField: true,
      }).length
    ).toBeGreaterThan(0);
  });

  test("task-mode read never rewrites durable state on any apply path", async () => {
    const readOnlyBlock = "Read-only tasks cannot apply onboarding state.";

    const audit = await fixture();
    await applySetup({
      ...recommendedOptions(audit.repo, audit.config),
      backfillStatus: "partial",
    });
    const auditBefore = await readFile(
      join(audit.repo, ".simple-changelogs.json"),
      "utf8"
    );
    const auditResult = await applySetup({
      auditVerified: true,
      backfillStatus: "completed",
      configDirectory: audit.config,
      confirm: true,
      distribution: "web",
      repo: audit.repo,
      taskMode: "read",
    });
    expect(auditResult.status).toBe("blocked");
    expect(auditResult.errors).toContain(readOnlyBlock);
    expect(
      await readFile(join(audit.repo, ".simple-changelogs.json"), "utf8")
    ).toBe(auditBefore);

    const guidance = await fixture();
    await writeJson(join(guidance.repo, ".simple-changelogs.json"), {
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "completed", version: 15 },
      newReleaseNoteSurfaces: "ask",
      publicVersioning: {
        major: "ask",
        minor: "ask",
        patch: "ask",
        suggestWhenAsking: true,
      },
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });
    const guidanceBefore = await readFile(
      join(guidance.repo, ".simple-changelogs.json"),
      "utf8"
    );
    const guidanceResult = await applySetup({
      configDirectory: guidance.config,
      confirm: true,
      distribution: "web",
      guidanceBackfill: "not-applicable",
      repo: guidance.repo,
      taskMode: "read",
    });
    expect(guidanceResult.status).toBe("blocked");
    expect(guidanceResult.errors).toContain(readOnlyBlock);
    expect(
      await readFile(join(guidance.repo, ".simple-changelogs.json"), "utf8")
    ).toBe(guidanceBefore);

    const contextual = await fixture();
    await applySetup(recommendedOptions(contextual.repo, contextual.config));
    const contextualBefore = await readFile(
      join(contextual.repo, ".simple-changelogs.json"),
      "utf8"
    );
    const contextualResult = await applySetup({
      configDirectory: contextual.config,
      confirm: true,
      distribution: "web",
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
      repo: contextual.repo,
      taskMode: "read",
    });
    expect(contextualResult.status).toBe("blocked");
    expect(contextualResult.errors).toContain(readOnlyBlock);
    expect(
      await readFile(join(contextual.repo, ".simple-changelogs.json"), "utf8")
    ).toBe(contextualBefore);
  });

  test("enters onboarding only for a write-capable task with missing policy", async () => {
    const { config, repo } = await fixture();

    const writeInspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });
    const readInspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "read",
    });

    expect(writeInspection.onboardingRequired).toBe(true);
    expect(writeInspection.status).toBe("needs-input");
    expect(readInspection.onboardingRequired).toBe(false);
    expect(readInspection.status).toBe("ready");
    expect(readInspection.writes).toEqual([]);
  });

  test("offers released history last and defaults confirmed setup to a backfill", async () => {
    const { config, repo } = await fixture();
    await writeFile(
      join(repo, "CHANGELOG.md"),
      "# Changelog\n\n## 1.0.0\n\n- Shipped.\n",
      "utf8"
    );

    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
    });
    const result = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(inspection.inventory.releasedHistoryCount).toBe(1);
    expect(inspection.unresolvedQuestions).toEqual([
      "release-note-surface-offer",
      "release-note-surface-components",
      "major-release-naming",
      "release-tags",
      "authoring-models",
      "preference-scope",
      "released-history-audit",
    ]);
    expect(inspection.unresolvedQuestions.at(-1)).toBe(
      "released-history-audit"
    );
    expect(result.status).toBe("configured");
    expect(result.selection.backfillStatus).toBe("partial");
    expect((policy.guidance as Record<string, unknown>).backfillStatus).toBe(
      "partial"
    );
  });

  test("valid repository policy suppresses repeat onboarding and wins over global defaults", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(config, "preferences.json"), {
      developerChangelog: "required",
      newReleaseNoteSurfaces: "allow",
      profile: "solo-developer",
      schemaVersion: 1,
      setupStyle: "recommended",
      signatures: "agent-and-timestamp",
    });
    await writeJson(join(repo, ".simple-changelogs.json"), {
      developerChangelog: "optional",
      distribution: "web",
      guidance: { backfillStatus: "declined", version: 4 },
      newReleaseNoteSurfaces: "existing-only",
      schemaVersion: 1,
      signatures: "none",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
    });

    expect(result.status).toBe("already-configured");
    expect(result.onboardingRequired).toBe(false);
    expect(result.recommendation.policy?.developerChangelog).toBe("optional");
    expect(result.recommendation.policy?.newReleaseNoteSurfaces).toBe(
      "existing-only"
    );
  });

  test("summarizes concrete project-type evidence before asking", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web-product",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
    });

    expect(result.detection.evidence).toContain(
      "Package metadata indicates a web application"
    );
    expect(result.inventory.scan.truncated).toBe(false);
    expect(result.inventory.surfaceApplicability).toEqual({
      cms: "not-detected",
      mobile: "not-detected",
      store: "not-detected",
      web: "detected",
      workspace: "not-detected",
    });
  });

  test("suppresses irrelevant mobile placement only after a complete, recognizable scan", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web-only-product",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });
    const configured = await applySetup({
      backfillStatus: "not-applicable",
      configDirectory: config,
      confirm: true,
      distribution: "full",
      repo,
      scope: "repository",
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(result.inventory.surfaceApplicability.mobile).toBe("not-detected");
    expect(result.inventory.surfaceApplicability.store).toBe("not-detected");
    expect(result.unresolvedQuestions).not.toContain(
      "mobile-release-note-placement"
    );
    expect(result.unresolvedQuestions).not.toContain(
      "product-topology-confirmation"
    );
    expect(configured.status).toBe("configured");
    expect(policy.mobileReleaseNotePlacement).toBe("mobile-only");
  });

  test("asks one topology confirmation when the scan cannot support exclusions", async () => {
    const { config, repo } = await fixture();

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.surfaceApplicability.mobile).toBe("uncertain");
    expect(result.inventory.surfaceApplicability.store).toBe("uncertain");
    expect(result.unresolvedQuestions).toContain(
      "product-topology-confirmation"
    );
    expect(result.unresolvedQuestions).not.toContain(
      "mobile-release-note-placement"
    );
  });

  test("does not infer absent surfaces from a truncated repository scan", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "large-web-product",
    });
    await mkdir(join(repo, "src"), { recursive: true });
    await Promise.all(
      Array.from({ length: 400 }, (_, index) =>
        writeFile(
          join(repo, "src", `module-${index.toString().padStart(3, "0")}.ts`),
          `export const value${index} = ${index};\n`,
          "utf8"
        )
      )
    );

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.scan).toEqual({
      filesInspected: 400,
      truncated: true,
    });
    expect(result.inventory.surfaceApplicability.web).toBe("detected");
    expect(result.inventory.surfaceApplicability.mobile).toBe("uncertain");
    expect(result.unresolvedQuestions).toContain(
      "product-topology-confirmation"
    );
  });

  test("skips installed agent skills so they cannot exhaust the scan", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web-product",
    });
    await Promise.all(
      [".agents", ".claude", ".codex", ".cursor"].map(async (harness) => {
        const rules = join(repo, harness, "skills", "vendored", "rules");
        await mkdir(rules, { recursive: true });
        await writeFile(join(rules, "..", "SKILL.md"), "# Vendored\n", "utf8");
        await Promise.all(
          Array.from({ length: 120 }, (_, index) =>
            writeFile(join(rules, `rule-${index}.md`), "# Rule\n", "utf8")
          )
        );
      })
    );

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.scan.truncated).toBe(false);
    expect(result.inventory.scan.filesInspected).toBeLessThan(10);
  });

  test("skips Git-ignored output so it cannot exhaust the scan", async () => {
    const { config, repo } = await fixture();
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init", "-q");
    await writeFile(join(repo, ".gitignore"), "generated/\nvendor/\n", "utf8");
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web-product",
    });
    await mkdir(join(repo, "generated"), { recursive: true });
    await Promise.all(
      Array.from({ length: 450 }, (_, index) =>
        writeFile(
          join(repo, "generated", `page-${index}.md`),
          "# Page\n",
          "utf8"
        )
      )
    );
    // A file tracked inside an ignored folder is still part of the product.
    await mkdir(join(repo, "vendor"), { recursive: true });
    await writeFile(join(repo, "vendor", "kept.md"), "# Kept\n", "utf8");
    await writeFile(join(repo, "vendor", "ignored.md"), "# Ignored\n", "utf8");
    git("add", "-f", "vendor/kept.md");
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src", "index.ts"), "export {};\n", "utf8");

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.scan).toEqual({
      filesInspected: 3,
      truncated: false,
    });
  });

  test("skips tracked tool folders so their plans cannot pose as destinations", async () => {
    const { config, repo } = await fixture();
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "ignore" });
    git("init", "-q");
    await writeJson(join(repo, "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web-product",
    });
    // Tracked editor and agent state outside any skills folder, including a
    // plan named for release notes and enough reports to exhaust the scan.
    const toolFiles: [string, string][] = [
      [".agents/react-doctor/report.md", "# Report\n"],
      [".claude/launch.json", "{}\n"],
      [".codex/config.toml", 'model = "default"\n'],
      [".cursor/plans/v1.2_release_notes.plan.md", "# Release notes plan\n"],
      [".cursor/rules/app.md", "# Rule\n"],
      ["apps/mobile/.maestro/auth/login.yaml", "- assertVisible: session\n"],
      ...Array.from({ length: 420 }, (_, index): [string, string] => [
        `.tool-reports/report-${index}.md`,
        "# Report\n",
      ]),
    ];
    // Storybook configuration is the hidden folder setup reads as evidence.
    const evidenceFiles: [string, string][] = [
      [".storybook/main.ts", "export default {};\n"],
    ];
    await Promise.all(
      [...toolFiles, ...evidenceFiles].map(async ([path, content]) => {
        await mkdir(join(repo, path, ".."), { recursive: true });
        await writeFile(join(repo, path), content, "utf8");
      })
    );
    git("add", "-A");

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
      taskMode: "read",
    });

    expect(result.inventory.destinations).toEqual([]);
    expect(result.inventory.cmsEvidence).toEqual([]);
    expect(result.inventory.designSystemEvidence).toEqual([
      "Repository-owned component library path: .storybook",
    ]);
    expect(result.inventory.scan).toEqual({
      filesInspected: 2,
      truncated: false,
    });
  });

  test("shares a truncated scan fairly within apps/ and within packages/", async () => {
    const apps = await fixture();
    await writeJson(join(apps.repo, "package.json"), {
      name: "monorepo",
      workspaces: ["apps/*"],
    });
    // The first app alone exceeds the scan cap.
    await mkdir(join(apps.repo, "apps", "mobile", "src"), { recursive: true });
    await Promise.all(
      Array.from({ length: 450 }, (_, index) =>
        writeFile(
          join(apps.repo, "apps", "mobile", "src", `screen-${index}.tsx`),
          "export {};\n",
          "utf8"
        )
      )
    );
    await Promise.all(
      ["admin", "release-notes"].map(async (route) => {
        const routeDirectory = join(apps.repo, "apps", "web", "app", route);
        await mkdir(routeDirectory, { recursive: true });
        await writeFile(
          join(routeDirectory, "page.tsx"),
          "export default function Page() {}\n",
          "utf8"
        );
      })
    );

    const appsResult = await inspectRepository({
      configDirectory: apps.config,
      distribution: "full",
      repo: apps.repo,
    });

    expect(appsResult.inventory.scan).toEqual({
      filesInspected: 400,
      truncated: true,
    });
    expect(appsResult.inventory.cmsEvidence).toContain(
      "CMS path: apps/web/app/admin/page.tsx"
    );
    expect(appsResult.inventory.destinations).toEqual([
      "apps/web/app/release-notes/page.tsx",
    ]);
    expect(appsResult.inventory.surfaceApplicability.cms).toBe("detected");

    const packages = await fixture();
    await writeJson(join(packages.repo, "package.json"), {
      name: "monorepo",
      workspaces: ["packages/*"],
    });
    await mkdir(join(packages.repo, "packages", "api", "src"), {
      recursive: true,
    });
    await Promise.all(
      Array.from({ length: 450 }, (_, index) =>
        writeFile(
          join(packages.repo, "packages", "api", "src", `route-${index}.ts`),
          "export {};\n",
          "utf8"
        )
      )
    );
    await mkdir(join(packages.repo, "packages", "ui", "src"), {
      recursive: true,
    });
    await writeFile(
      join(packages.repo, "packages", "ui", "src", "button.tsx"),
      "export const Button = () => null;\n",
      "utf8"
    );

    const packagesResult = await inspectRepository({
      configDirectory: packages.config,
      distribution: "full",
      repo: packages.repo,
    });

    expect(packagesResult.inventory.scan.truncated).toBe(true);
    expect(packagesResult.inventory.designSystemEvidence).toEqual([
      "Repository-owned component library path: packages/ui",
    ]);
  });

  test("keeps apps/ ahead of packages/ when a truncated scan holds both", async () => {
    // Pooling both parents let CLI and library packages displace real app
    // destinations, so members share only within their own parent.
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      name: "monorepo",
      workspaces: ["apps/*", "packages/*"],
    });
    await mkdir(join(repo, "apps", "a", "src"), { recursive: true });
    await Promise.all(
      Array.from({ length: 450 }, (_, index) =>
        writeFile(
          join(repo, "apps", "a", "src", `screen-${index}.tsx`),
          "export {};\n",
          "utf8"
        )
      )
    );
    const notesDirectory = join(repo, "packages", "cli", "src");
    await mkdir(notesDirectory, { recursive: true });
    await writeFile(
      join(notesDirectory, "release-notes.ts"),
      "export const releaseNotes = [];\n",
      "utf8"
    );

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.scan).toEqual({
      filesInspected: 400,
      truncated: true,
    });
    expect(result.inventory.destinations).toEqual([]);
  });

  test("reads each workspace app's own manifest for surface evidence", async () => {
    const { config, repo } = await fixture();
    // A docs folder that sorts before apps/ fills the capped walk first.
    await mkdir(join(repo, "aaa-docs"), { recursive: true });
    await Promise.all(
      Array.from({ length: 420 }, (_, index) =>
        writeFile(
          join(repo, "aaa-docs", `page-${index}.md`),
          "# Page\n",
          "utf8"
        )
      )
    );
    await writeJson(join(repo, "package.json"), {
      name: "monorepo",
      workspaces: ["apps/*"],
    });
    await mkdir(join(repo, "apps", "web"), { recursive: true });
    await mkdir(join(repo, "apps", "mobile"), { recursive: true });
    await writeJson(join(repo, "apps", "web", "package.json"), {
      dependencies: { next: "16.0.0", react: "20.0.0" },
      name: "web",
    });
    await writeJson(join(repo, "apps", "mobile", "package.json"), {
      dependencies: { expo: "55.0.0", react: "20.0.0" },
      name: "mobile",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.scan.truncated).toBe(true);
    expect(result.inventory.surfaceApplicability.web).toBe("detected");
    expect(result.inventory.surfaceApplicability.mobile).toBe("detected");
  });

  test("does not read an Expo app's react as web evidence", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      name: "monorepo",
      workspaces: ["apps/*"],
    });
    await mkdir(join(repo, "apps", "mobile"), { recursive: true });
    await writeJson(join(repo, "apps", "mobile", "package.json"), {
      dependencies: { expo: "55.0.0", react: "20.0.0" },
      name: "mobile",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.surfaceApplicability.mobile).toBe("detected");
    expect(result.inventory.surfaceApplicability.web).not.toBe("detected");

    // A universal app that also renders to the DOM is web evidence.
    await writeJson(join(repo, "apps", "mobile", "package.json"), {
      dependencies: {
        expo: "55.0.0",
        react: "20.0.0",
        "react-native-web": "1.0.0",
      },
      name: "mobile",
    });
    const universal = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });
    expect(universal.inventory.surfaceApplicability.web).toBe("detected");
  });

  test("separates editorial update candidates from release-note-named candidates", async () => {
    const { config, repo } = await fixture();
    await mkdir(join(repo, "src", "routes"), { recursive: true });
    await writeFile(
      join(repo, "src", "routes", "updates.tsx"),
      "export const Updates = () => 'Editorial product stories';\n",
      "utf8"
    );
    await writeFile(
      join(repo, "src", "routes", "release-notes.tsx"),
      "export const ReleaseNotes = () => 'Version history';\n",
      "utf8"
    );

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
    });

    expect(result.inventory.adjacentDestinations).toEqual([
      "src/routes/updates.tsx",
    ]);
    expect(result.inventory.destinations).toEqual([
      "src/routes/release-notes.tsx",
    ]);
    expect(result.unresolvedQuestions).toContain(
      "release-note-destination-verification"
    );
    expect(result.detection.evidence).toContain(
      "1 updates, news, blog, or announcement destination candidate(s) found"
    );
    expect(result.detection.evidence).toContain(
      "1 release-note-named destination candidate(s) found"
    );
  });

  test("asks for component guidance when React has utility CSS but no design system", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { react: "19.0.0", tailwindcss: "4.0.0" },
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
    });

    expect(result.inventory.designSystemEvidence).toEqual([]);
    expect(result.detection.evidence).toContain("Utility CSS is present");
    expect(result.detection.evidence).toContain(
      "Package metadata indicates a React component model"
    );
    expect(result.unresolvedQuestions).toContain(
      "release-note-surface-components"
    );
  });

  test("detects established component libraries and raw Radix primitives separately", async () => {
    const established = await fixture();
    await writeJson(join(established.repo, "package.json"), {
      dependencies: { "@mui/material": "7.0.0", react: "19.0.0" },
    });
    const establishedResult = await inspectRepository({
      configDirectory: established.config,
      distribution: "web",
      repo: established.repo,
    });

    expect(establishedResult.inventory.designSystemEvidence).toEqual([
      "Component library dependency: @mui/material",
    ]);
    expect(establishedResult.unresolvedQuestions).not.toContain(
      "release-note-surface-components"
    );

    const radix = await fixture();
    await writeJson(join(radix.repo, "package.json"), {
      dependencies: { "@radix-ui/react-dialog": "1.0.0", react: "19.0.0" },
    });
    const radixResult = await inspectRepository({
      configDirectory: radix.config,
      distribution: "web",
      repo: radix.repo,
    });

    expect(radixResult.inventory.designSystemEvidence).toEqual([]);
    expect(radixResult.detection.evidence).toContain(
      "Unstyled Radix component primitives are present"
    );
    expect(radixResult.unresolvedQuestions).toContain(
      "release-note-surface-components"
    );
  });

  test("reports product topology separately from release-note destination candidates", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, "package.json"), {
      dependencies: { expo: "55.0.0", react: "19.0.0" },
    });
    await mkdir(join(repo, "apps", "web", "src"), { recursive: true });
    await mkdir(join(repo, "apps", "mobile", "src"), { recursive: true });
    await mkdir(join(repo, "apps", "cms", "src"), { recursive: true });
    await mkdir(join(repo, "fastlane", "metadata", "en-US"), {
      recursive: true,
    });
    await Promise.all([
      writeFile(
        join(repo, "apps", "web", "src", "release-notes.tsx"),
        "export const ReleaseNotes = () => 'Web history';\n",
        "utf8"
      ),
      writeFile(
        join(repo, "apps", "mobile", "src", "home.tsx"),
        "export const Home = () => 'Mobile app';\n",
        "utf8"
      ),
      writeFile(
        join(repo, "apps", "cms", "src", "route.ts"),
        "export const access = 'authenticated operator';\n",
        "utf8"
      ),
      writeFile(
        join(repo, "fastlane", "metadata", "en-US", "release-notes.json"),
        "{}\n",
        "utf8"
      ),
    ]);

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.destinations).toContain(
      "apps/web/src/release-notes.tsx"
    );
    // Root react beside expo is the mobile renderer; web comes from apps/web.
    expect(result.inventory.surfaceStructureEvidence.web).toContain(
      "Web application path: apps/web/src/release-notes.tsx"
    );
    expect(result.inventory.surfaceStructureEvidence.web).not.toContain(
      "Web application dependency: react"
    );
    expect(result.detection.evidence).not.toContain(
      "Package metadata indicates a web application"
    );
    expect(result.inventory.surfaceStructureEvidence.mobile).toContain(
      "Mobile application dependency: expo"
    );
    expect(result.inventory.surfaceStructureEvidence.cms).toContain(
      "CMS path: apps/cms/src/route.ts"
    );
    expect(result.inventory.surfaceStructureEvidence.store).toContain(
      "Store-release metadata path: fastlane/metadata/en-US/release-notes.json"
    );
    expect(result.inventory.surfaceStructureEvidence.workspace).toEqual([
      "Workspace application path: apps/cms",
      "Workspace application path: apps/mobile",
      "Workspace application path: apps/web",
    ]);
    expect(result.inventory.surfaceApplicability).toEqual({
      cms: "detected",
      mobile: "detected",
      store: "detected",
      web: "detected",
      workspace: "detected",
    });
    expect(result.unresolvedQuestions).toContain(
      "mobile-release-note-placement"
    );
  });

  test("recognizes conventional web routes without treating store metadata as a mobile app", async () => {
    const { config, repo } = await fixture();
    await mkdir(join(repo, "src", "routes"), { recursive: true });
    await mkdir(
      join(repo, "fastlane", "metadata", "android", "en-US", "changelogs"),
      { recursive: true }
    );
    await Promise.all([
      writeFile(
        join(repo, "src", "routes", "release-notes.tsx"),
        "export const ReleaseNotes = () => 'Web history';\n",
        "utf8"
      ),
      writeFile(
        join(
          repo,
          "fastlane",
          "metadata",
          "android",
          "en-US",
          "changelogs",
          "120.txt"
        ),
        "Store update notes.\n",
        "utf8"
      ),
    ]);

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.inventory.surfaceStructureEvidence.web).toContain(
      "Web application path: src/routes/release-notes.tsx"
    );
    expect(result.inventory.surfaceStructureEvidence.store).toContain(
      "Store-release metadata path: fastlane/metadata/android/en-US/changelogs/120.txt"
    );
    expect(result.inventory.surfaceStructureEvidence.mobile).toEqual([]);
    expect(result.inventory.surfaceApplicability.mobile).toBe("not-detected");
    expect(result.inventory.surfaceApplicability.store).toBe("detected");
  });

  test("offers a surface only where a distribution can own one", async () => {
    const product = await fixture();
    const productResult = await inspectRepository({
      configDirectory: product.config,
      distribution: "mobile",
      repo: product.repo,
    });

    expect(productResult.unresolvedQuestions).toContain(
      "release-note-surface-offer"
    );

    const cms = await fixture();
    const cmsResult = await inspectRepository({
      configDirectory: cms.config,
      distribution: "cms",
      repo: cms.repo,
    });

    expect(cmsResult.unresolvedQuestions).toContain(
      "release-note-surface-offer"
    );

    const skill = await fixture();
    const skillResult = await inspectRepository({
      configDirectory: skill.config,
      distribution: "skill-repository",
      repo: skill.repo,
    });

    expect(skillResult.unresolvedQuestions).not.toContain(
      "release-note-surface-offer"
    );
    expect(skillResult.unresolvedQuestions).not.toContain(
      "release-note-surface-components"
    );
  });

  test("keeps the mobile placement requirement pinned to guidance version 6", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs.json"), {
      developerChangelog: "required",
      distribution: "full",
      guidance: { backfillStatus: "not-applicable", version: 6 },
      newReleaseNoteSurfaces: "allow",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "full",
      repo,
    });

    expect(result.policy?.state).toBe("malformed");
    expect(result.errors.join(" ")).toContain(
      "mobileReleaseNotePlacement is required"
    );
  });
});

describe("setup application", () => {
  test("requires complete granular version flags and stores the resolved policy", async () => {
    const partial = await fixture();
    const blocked = await applySetup({
      ...recommendedOptions(partial.repo, partial.config),
      publicVersionPatch: "automatic",
    });
    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("requires --version-patch");

    const custom = await fixture();
    const configured = await applySetup({
      ...recommendedOptions(custom.repo, custom.config),
      publicVersionMajor: "ask",
      publicVersionMinor: "automatic",
      publicVersionPatch: "automatic",
      publicVersionSuggestions: "off",
    });
    const policy = await readJson(join(custom.repo, ".simple-changelogs.json"));
    expect(configured.status).toBe("configured");
    expect(policy.publicVersioning).toEqual({
      major: "ask",
      minor: "automatic",
      patch: "automatic",
      suggestWhenAsking: false,
    });
    expect(configured.publicVersioning?.source).toBe("repository-policy");
    expect(configured.ownerWriteReceipt).toMatchObject({
      destination: ".simple-changelogs.json",
      owner: "simple-changelogs",
      status: "completed",
      written: true,
    });
  });

  test("does not activate automatic global preferences before confirmation", async () => {
    const { config, repo } = await fixture();
    await mkdir(config, { recursive: true });
    await writeJson(join(config, "preferences.json"), {
      developerChangelog: "required",
      newReleaseNoteSurfaces: "ask",
      profile: "solo-developer",
      publicVersioning: {
        major: "automatic",
        minor: "automatic",
        patch: "automatic",
        suggestWhenAsking: true,
      },
      schemaVersion: 1,
      setupStyle: "recommended",
      signatures: "agent-and-timestamp",
    });

    const result = await inspectRepository({
      configDirectory: config,
      distribution: "web",
      repo,
      taskMode: "write",
    });
    expect(result.recommendation.policy?.publicVersioning?.patch).toBe(
      "automatic"
    );
    expect(result.recommendation.policy?.newReleaseNoteSurfaces).toBe("ask");
    expect(result.onboardingContribution).toMatchObject({
      destination: ".simple-changelogs.json",
      owner: "simple-changelogs",
      questions: [
        { id: "major-release-naming", required: true },
        { id: "public-version-actions", required: true },
        { id: "release-tags", required: true },
        { id: "authoring-models", required: false },
      ],
      resolvedPolicy: {
        major: "automatic",
        minor: "automatic",
        patch: "automatic",
      },
      resolvedPreferences: {
        majorReleaseNaming: "named",
        releaseNoteGrouping: "product-areas",
        releaseTags: "v{version}",
      },
    });
    expect(result.publicVersioning?.effective.patch).toBe("ask");
    expect(result.publicVersioning?.source).toBe("missing-field-default");
  });

  test("requires mobile placement and records each distribution's current guidance", async () => {
    const full = await fixture();
    const fullOptions = {
      backfillStatus: "not-applicable" as const,
      configDirectory: full.config,
      confirm: true,
      distribution: "full" as const,
      repo: full.repo,
      scope: "repository" as const,
    };

    const blocked = await applySetup(fullOptions);
    const configured = await applySetup({
      ...fullOptions,
      mobileReleaseNotePlacement: "store-only",
    });
    const fullPolicy = await readJson(
      join(full.repo, ".simple-changelogs.json")
    );

    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("--mobile-placement");
    expect(configured.status).toBe("configured");
    expect(fullPolicy.mobileReleaseNotePlacement).toBe("store-only");
    expect((fullPolicy.guidance as Record<string, unknown>).version).toBe(33);
    expect(fullPolicy.releaseTags).toBe("v{version}");

    // Every distribution shares one guidance number.
    const distributionVersions = [
      ["web", 33],
      ["mobile", 33],
      ["web-cms", 33],
      ["skill-repository", 33],
    ] as const;
    const versions = await Promise.all(
      distributionVersions.map(async ([distribution]) => {
        const current = await fixture();
        const result = await applySetup({
          backfillStatus: "not-applicable",
          cmsAuthProven: distribution === "web-cms",
          cmsRoute: distribution === "web-cms" ? "/admin/changelog" : undefined,
          cmsSurfaceProven: distribution === "web-cms",
          configDirectory: current.config,
          confirm: true,
          distribution,
          repo: current.repo,
          scope: "repository",
        });
        const policy = await readJson(
          join(current.repo, ".simple-changelogs.json")
        );
        return {
          distribution,
          status: result.status,
          version: (policy.guidance as Record<string, unknown>).version,
        };
      })
    );

    expect(versions).toEqual(
      distributionVersions.map(([distribution, version]) => ({
        distribution,
        status: "configured",
        version,
      }))
    );
  });

  test("maps customized choices, creates only selected histories, and is idempotent", async () => {
    const { config, repo } = await fixture();
    const options = {
      ...recommendedOptions(repo, config),
      developerChangelog: "optional" as const,
      newReleaseNoteSurfaces: "existing-only" as const,
      setupStyle: "customized" as const,
      signatures: "none" as const,
    };

    const first = await applySetup(options);
    const firstChangelog = await readFile(join(repo, "CHANGELOG.md"), "utf8");
    const second = await applySetup(options);

    expect(first.status).toBe("configured");
    expect(first.selection).toMatchObject({
      backfillStatus: "not-applicable",
      developerChangelog: "optional",
      majorReleaseNaming: "named",
      newReleaseNoteSurfaces: "existing-only",
      publicVersioning: {
        major: "ask",
        minor: "ask",
        patch: "ask",
        suggestWhenAsking: true,
      },
      releaseNoteGrouping: "product-areas",
      scope: "repository",
      setupStyle: "customized",
      signatures: "none",
    });
    expect(existsSync(join(repo, "DEVELOPER_CHANGELOG.md"))).toBe(false);
    expect(second.status).toBe("already-configured");
    expect(await readFile(join(repo, "CHANGELOG.md"), "utf8")).toBe(
      firstChangelog
    );
  });

  test("stores release grouping and major naming defaults, custom choices, and global prefills", async () => {
    const defaults = await fixture();
    await applySetup(recommendedOptions(defaults.repo, defaults.config));
    const defaultPolicy = await readJson(
      join(defaults.repo, ".simple-changelogs.json")
    );
    expect(defaultPolicy.releaseNoteGrouping).toBe("product-areas");
    expect(defaultPolicy.majorReleaseNaming).toBe("named");

    const custom = await fixture();
    const configured = await applySetup({
      ...recommendedOptions(custom.repo, custom.config),
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
      scope: "all-projects",
    });
    const customPolicy = await readJson(
      join(custom.repo, ".simple-changelogs.json")
    );
    const preferences = await readJson(
      resolveGlobalPreferencesPath(custom.config)
    );

    expect(configured.selection).toMatchObject({
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
    });
    expect(customPolicy.majorReleaseNaming).toBe("version-only");
    expect(customPolicy.releaseNoteGrouping).toBe("flat");
    expect(preferences.majorReleaseNaming).toBe("version-only");
    expect(preferences.releaseNoteGrouping).toBe("flat");
  });

  test("UI label emphasis defaults off, supports explicit on/off, and rejects malformed settings", async () => {
    const { config, repo } = await fixture();
    const policy = join(repo, ".simple-changelogs.json");
    const flag = (value: string) =>
      parseCli(["apply", "--emphasize-ui-terms", value]).options
        .emphasizeUiTerms;
    expect(() => flag("yes")).toThrow("on, off");
    const defaults = await fixture();
    await applySetup(recommendedOptions(defaults.repo, defaults.config));
    expect(
      (await readJson(join(defaults.repo, ".simple-changelogs.json")))
        .emphasizeUiTerms
    ).toBeUndefined();
    await applySetup({
      ...recommendedOptions(repo, config),
      emphasizeUiTerms: flag("on"),
      scope: "all-projects",
    });
    const initial = await readJson(policy);
    expect(initial.emphasizeUiTerms).toBe(true);
    expect(
      (await readJson(resolveGlobalPreferencesPath(config))).emphasizeUiTerms
    ).toBe(true);
    const change = {
      configDirectory: config,
      distribution: "web" as const,
      emphasizeUiTerms: flag("off"),
      repo,
    };
    expect((await applySetup(change)).status).toBe("blocked");
    await applySetup({ ...change, confirm: true });
    expect(await readJson(policy)).toEqual({
      ...initial,
      emphasizeUiTerms: false,
    });
    await writeFile(
      policy,
      JSON.stringify({ ...initial, emphasizeUiTerms: "yes" })
    );
    expect(
      (
        await inspectRepository({
          configDirectory: config,
          distribution: "web",
          repo,
        })
      ).status
    ).toBe("blocked");
  });

  test("updates release organization preferences without disturbing configured policy", async () => {
    const { config, repo } = await fixture();
    await applySetup(recommendedOptions(repo, config));
    const before = await readJson(join(repo, ".simple-changelogs.json"));

    const blocked = await applySetup({
      configDirectory: config,
      distribution: "web",
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
      repo,
    });
    const updated = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
      repo,
    });
    const after = await readJson(join(repo, ".simple-changelogs.json"));

    expect(blocked.status).toBe("blocked");
    expect(updated.status).toBe("configured");
    expect(after).toEqual({
      ...before,
      majorReleaseNaming: "version-only",
      releaseNoteGrouping: "flat",
    });
  });

  test("records an explicit component source and defaults detected systems to project components", async () => {
    const explicit = await fixture();
    const explicitResult = await applySetup({
      ...recommendedOptions(explicit.repo, explicit.config),
      newReleaseNoteSurfaceComponents: "recommended-web-components",
    });
    const explicitPolicy = await readJson(
      join(explicit.repo, ".simple-changelogs.json")
    );

    expect(explicitResult.status).toBe("configured");
    expect(explicitResult.selection.newReleaseNoteSurfaceComponents).toBe(
      "recommended-web-components"
    );
    expect(explicitPolicy.newReleaseNoteSurfaceComponents).toBe(
      "recommended-web-components"
    );

    const detected = await fixture();
    await writeJson(join(detected.repo, "package.json"), {
      dependencies: { "@mantine/core": "8.0.0", react: "19.0.0" },
    });
    const detectedResult = await applySetup(
      recommendedOptions(detected.repo, detected.config)
    );
    const detectedPolicy = await readJson(
      join(detected.repo, ".simple-changelogs.json")
    );

    expect(detectedResult.selection.newReleaseNoteSurfaceComponents).toBe(
      "project-components"
    );
    expect(detectedPolicy.newReleaseNoteSurfaceComponents).toBe(
      "project-components"
    );
  });

  test("run-only scope writes no policy, preferences, or histories", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup({
      backfillStatus: "not-applicable",
      configDirectory: config,
      distribution: "mobile",
      repo,
      scope: "run-only",
    });

    expect(result.status).toBe("run-only");
    expect(result.writes).toEqual([]);
    expect(await readdir(repo)).toEqual([]);
    expect(await readdir(config)).toEqual([]);
  });

  test("all-projects scope stores only closed reusable defaults with private permissions", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup({
      ...recommendedOptions(repo, config),
      developerChangelog: "optional",
      newReleaseNoteSurfaces: "existing-only",
      scope: "all-projects",
      setupStyle: "customized",
      signatures: "none",
    });
    const path = resolveGlobalPreferencesPath(config);
    const preferences = await readJson(path);
    const mode = (await lstat(path)).mode % 0o1000;

    expect(result.status).toBe("configured");
    expect(validateGlobalPreferences(preferences).errors).toEqual([]);
    expect(Object.keys(preferences).sort()).toEqual([
      "developerChangelog",
      "majorReleaseNaming",
      "newReleaseNoteSurfaces",
      "profile",
      "publicVersioning",
      "releaseNoteGrouping",
      "schemaVersion",
      "setupStyle",
      "signatures",
    ]);
    expect(JSON.stringify(preferences)).not.toContain(repo);
    expect(mode).toBe(0o600);
  });

  test("malformed global state is preserved and blocks only all-projects scope", async () => {
    const { config, repo } = await fixture();
    const path = join(config, "preferences.json");
    await writeJson(path, { repository: repo, schemaVersion: 1 });
    const before = await readFile(path, "utf8");

    const blocked = await applySetup({
      ...recommendedOptions(repo, config),
      scope: "all-projects",
    });
    const repositoryOnly = await applySetup({
      ...recommendedOptions(repo, config),
      scope: "repository",
    });

    expect(blocked.status).toBe("blocked");
    expect(repositoryOnly.status).toBe("configured");
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test("malformed and symbolic-link repository policy targets are preserved", async () => {
    const malformed = await fixture();
    const malformedPath = join(malformed.repo, ".simple-changelogs.json");
    await writeFile(malformedPath, "{ broken", "utf8");
    const malformedBefore = await readFile(malformedPath, "utf8");
    const malformedResult = await applySetup(
      recommendedOptions(malformed.repo, malformed.config)
    );

    const linked = await fixture();
    const outside = join(linked.config, "outside.json");
    await writeFile(outside, "outside\n", "utf8");
    await symlink(outside, join(linked.repo, ".simple-changelogs.json"));
    const linkedResult = await applySetup(
      recommendedOptions(linked.repo, linked.config)
    );

    expect(malformedResult.status).toBe("blocked");
    expect(await readFile(malformedPath, "utf8")).toBe(malformedBefore);
    expect(linkedResult.status).toBe("blocked");
    expect(await readFile(outside, "utf8")).toBe("outside\n");
  });

  test("records audit-now as partial and requires verification before completion", async () => {
    const { config, repo } = await fixture();
    await writeFile(
      join(repo, "CHANGELOG.md"),
      "# Changelog\n\n## 1.0.0\n\n- Shipped.\n",
      "utf8"
    );
    const partial = await applySetup({
      ...recommendedOptions(repo, config),
      backfillStatus: "partial",
    });
    const unverified = await applySetup({
      backfillStatus: "completed",
      configDirectory: config,
      confirm: true,
      distribution: "web",
      repo,
    });
    const statusAfterUnverified = (
      (await readJson(join(repo, ".simple-changelogs.json")))
        .guidance as Record<string, unknown>
    ).backfillStatus;
    const completed = await applySetup({
      auditVerified: true,
      backfillStatus: "completed",
      configDirectory: config,
      confirm: true,
      distribution: "web",
      repo,
    });

    expect(partial.status).toBe("configured");
    expect(unverified.status).toBe("blocked");
    expect(statusAfterUnverified).toBe("partial");
    expect(
      (
        (await readJson(join(repo, ".simple-changelogs.json")))
          .guidance as Record<string, unknown>
      ).backfillStatus
    ).toBe("completed");
    expect(completed.status).toBe("configured");
  });

  test("persists an explicit cross-surface versioning answer", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup({
      ...recommendedOptions(repo, config),
      crossSurfaceVersioning: "independent",
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(result.status).toBe("configured");
    expect(result.selection.crossSurfaceVersioning).toBe("independent");
    expect(policy.crossSurfaceVersioning).toBe("independent");
  });

  test("omits cross-surface versioning when no answer is supplied", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup(recommendedOptions(repo, config));
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(result.status).toBe("configured");
    expect(Object.hasOwn(policy, "crossSurfaceVersioning")).toBe(false);
  });

  test("records a relationship answer against valid policy without disturbing other values", async () => {
    const { config, repo } = await fixture();
    const stored = {
      developerChangelog: "optional" as const,
      distribution: "full" as const,
      guidance: { backfillStatus: "declined" as const, version: 8 },
      mobileReleaseNotePlacement: "web-tabs" as const,
      newReleaseNoteSurfaceComponents: "recommended-web-radix" as const,
      newReleaseNoteSurfaces: "existing-only" as const,
      schemaVersion: 1 as const,
      signatures: "none" as const,
    };
    await writeJson(join(repo, ".simple-changelogs.json"), stored);

    const blocked = await applySetup({
      configDirectory: config,
      crossSurfaceVersioning: "mixed",
      distribution: "full",
      repo,
    });
    const updated = await applySetup({
      configDirectory: config,
      confirm: true,
      crossSurfaceVersioning: "mixed",
      distribution: "full",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("Confirmation is required");
    expect(updated.status).toBe("configured");
    expect(updated.writes).toEqual([
      {
        kind: "repository-policy",
        path: join(repo, ".simple-changelogs.json"),
        written: true,
      },
    ]);
    expect(policy).toEqual({ ...stored, crossSurfaceVersioning: "mixed" });
  });

  test("treats a matching stored relationship as already configured", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs.json"), {
      crossSurfaceVersioning: "shared",
      developerChangelog: "required",
      distribution: "web",
      guidance: { backfillStatus: "not-applicable", version: 7 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });

    const result = await applySetup({
      configDirectory: config,
      confirm: true,
      crossSurfaceVersioning: "shared",
      distribution: "web",
      repo,
    });

    expect(result.status).toBe("already-configured");
    expect(result.writes).toEqual([]);
  });

  test("keeps cross-surface versioning out of global preferences", async () => {
    const { config, repo } = await fixture();

    await applySetup({
      ...recommendedOptions(repo, config),
      crossSurfaceVersioning: "independent",
      scope: "all-projects",
    });
    const preferences = await readJson(resolveGlobalPreferencesPath(config));

    expect(Object.hasOwn(preferences, "crossSurfaceVersioning")).toBe(false);
  });

  test("persists every release-note environment scope", async () => {
    await Promise.all(
      (
        [
          "all-environments",
          "non-production",
          "production-only",
          "disabled",
        ] as const
      ).map(async (releaseNoteEnvironmentScope) => {
        const { config, repo } = await fixture();
        const result = await applySetup({
          ...recommendedOptions(repo, config),
          releaseNoteEnvironmentScope,
        });
        const policy = await readJson(join(repo, ".simple-changelogs.json"));

        expect(result.status).toBe("configured");
        expect(result.selection.releaseNoteEnvironmentScope).toBe(
          releaseNoteEnvironmentScope
        );
        expect(policy.releaseNoteEnvironmentScope).toBe(
          releaseNoteEnvironmentScope
        );
      })
    );
  });

  test("updates release-note environment scope without disturbing configured policy", async () => {
    const { config, repo } = await fixture();
    const stored = {
      developerChangelog: "optional" as const,
      distribution: "web" as const,
      guidance: { backfillStatus: "declined" as const, version: 8 },
      newReleaseNoteSurfaceComponents: "recommended-web-radix" as const,
      newReleaseNoteSurfaces: "existing-only" as const,
      schemaVersion: 1 as const,
      signatures: "none" as const,
    };
    await writeJson(join(repo, ".simple-changelogs.json"), stored);

    const blocked = await applySetup({
      configDirectory: config,
      distribution: "web",
      releaseNoteEnvironmentScope: "non-production",
      repo,
    });
    const updated = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      releaseNoteEnvironmentScope: "non-production",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("Confirmation is required");
    expect(updated.status).toBe("configured");
    expect(policy).toEqual({
      ...stored,
      releaseNoteEnvironmentScope: "non-production",
    });
  });

  test("keeps release-note environment scope out of global preferences", async () => {
    const { config, repo } = await fixture();

    await applySetup({
      ...recommendedOptions(repo, config),
      releaseNoteEnvironmentScope: "non-production",
      scope: "all-projects",
    });
    const preferences = await readJson(resolveGlobalPreferencesPath(config));

    expect(Object.hasOwn(preferences, "releaseNoteEnvironmentScope")).toBe(
      false
    );
  });

  test("persists every release-note link policy", async () => {
    await Promise.all(
      (["when-useful", "ask", "disabled"] as const).map(
        async (releaseNoteLinks) => {
          const { config, repo } = await fixture();
          const result = await applySetup({
            ...recommendedOptions(repo, config),
            releaseNoteLinks,
          });
          const policy = await readJson(join(repo, ".simple-changelogs.json"));

          expect(result.status).toBe("configured");
          expect(result.selection.releaseNoteLinks).toBe(releaseNoteLinks);
          expect(policy.releaseNoteLinks).toBe(releaseNoteLinks);
        }
      )
    );
  });

  test("updates release-note links without disturbing configured policy", async () => {
    const { config, repo } = await fixture();
    const stored = {
      developerChangelog: "optional" as const,
      distribution: "web" as const,
      guidance: { backfillStatus: "declined" as const, version: 12 },
      newReleaseNoteSurfaceComponents: "recommended-web-radix" as const,
      newReleaseNoteSurfaces: "existing-only" as const,
      releaseNoteEnvironmentScope: "non-production" as const,
      schemaVersion: 1 as const,
      signatures: "none" as const,
    };
    await writeJson(join(repo, ".simple-changelogs.json"), stored);

    const blocked = await applySetup({
      configDirectory: config,
      distribution: "web",
      releaseNoteLinks: "when-useful",
      repo,
    });
    const updated = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      releaseNoteLinks: "when-useful",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs.json"));

    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("Confirmation is required");
    expect(updated.status).toBe("configured");
    expect(policy).toEqual({ ...stored, releaseNoteLinks: "when-useful" });
  });

  test("keeps release-note links out of global preferences", async () => {
    const { config, repo } = await fixture();

    await applySetup({
      ...recommendedOptions(repo, config),
      releaseNoteLinks: "when-useful",
      scope: "all-projects",
    });
    const preferences = await readJson(resolveGlobalPreferencesPath(config));

    expect(Object.hasOwn(preferences, "releaseNoteLinks")).toBe(false);
  });
});

describe("distribution and CMS boundaries", () => {
  test("surfaces and acknowledges CMS-only guidance updates", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs-cms.json"), {
      changelogPath: "CMS_CHANGELOG.json",
      cmsSurface: {
        access: "authenticated-operators",
        route: "/admin/changelog",
      },
      guidance: { backfillStatus: "completed", version: 1 },
      newReleaseNoteSurfaces: "existing-only",
      schemaVersion: 1,
    });

    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "cms",
      repo,
      taskMode: "write",
    });
    const recorded = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "cms",
      guidanceBackfill: "not-applicable",
      repo,
    });
    const policy = await readJson(join(repo, ".simple-changelogs-cms.json"));

    expect(inspection.guidanceUpdate).toMatchObject({
      currentVersion: 33,
      recordedVersion: 1,
    });
    // CMS history has no release, so the notice never asks about tags; it
    // asks only the authoring question, which no sidecar has answered yet.
    expect(inspection.guidanceUpdate?.questions).toEqual(["authoring-models"]);
    expect(recorded.status).toBe("configured");
    expect(policy.guidance).toEqual({
      backfillStatus: "not-applicable",
      version: 33,
    });
    expect(Object.hasOwn(policy, "releaseTags")).toBe(false);
  });

  test("distribution conflicts stop before writing", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(repo, ".simple-changelogs.json"), {
      developerChangelog: "required",
      distribution: "mobile",
      guidance: { backfillStatus: "not-applicable", version: 4 },
      newReleaseNoteSurfaces: "ask",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });

    const result = await applySetup(recommendedOptions(repo, config));

    expect(result.status).toBe("blocked");
    expect(result.detection.confidence).toBe("conflict");
  });

  test("CMS setup requires proven authentication, route, and contained source", async () => {
    const { config, repo } = await fixture();
    const blocked = await applySetup({
      backfillStatus: "not-applicable",
      configDirectory: config,
      confirm: true,
      distribution: "cms",
      repo,
      scope: "repository",
    });
    const traversal = await applySetup({
      backfillStatus: "not-applicable",
      cmsAuthProven: true,
      cmsChangelog: "../outside.json",
      cmsRoute: "/admin/changelog",
      cmsSurfaceProven: true,
      configDirectory: config,
      confirm: true,
      distribution: "cms",
      repo,
      scope: "repository",
    });

    expect(blocked.status).toBe("blocked");
    expect(blocked.errors.join(" ")).toContain("cms-auth-proven");
    expect(traversal.status).toBe("blocked");
    expect(traversal.errors.join(" ")).toContain("repository-root");
  });

  test("CMS ignores global surface authority and writes authenticated repository state", async () => {
    const { config, repo } = await fixture();
    await writeJson(join(config, "preferences.json"), {
      developerChangelog: "optional",
      newReleaseNoteSurfaces: "allow",
      profile: "solo-developer",
      schemaVersion: 1,
      setupStyle: "customized",
      signatures: "none",
    });

    const result = await applySetup({
      backfillStatus: "not-applicable",
      cmsAuthProven: true,
      cmsRoute: "/admin/changelog",
      cmsSurfaceProven: true,
      configDirectory: config,
      confirm: true,
      distribution: "cms",
      repo,
      scope: "all-projects",
    });
    const policy = await readJson(join(repo, ".simple-changelogs-cms.json"));
    const preferences = await readJson(join(config, "preferences.json"));

    expect(result.status).toBe("configured");
    expect(policy.newReleaseNoteSurfaces).toBe("existing-only");
    expect(preferences.newReleaseNoteSurfaces).toBe("allow");
    expect(policy).not.toHaveProperty("developerChangelog");
    expect(policy).not.toHaveProperty("signatures");
  });

  test("web+CMS writes both validated policies in one setup transaction", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup({
      backfillStatus: "not-applicable",
      cmsAuthProven: true,
      cmsRoute: "/admin/changelog",
      cmsSurfaceProven: true,
      configDirectory: config,
      confirm: true,
      distribution: "web-cms",
      repo,
      scope: "repository",
    });

    expect(result.status).toBe("configured");
    expect(existsSync(join(repo, ".simple-changelogs.json"))).toBe(true);
    expect(existsSync(join(repo, ".simple-changelogs-cms.json"))).toBe(true);
    expect(
      existsSync(join(repo, ".simple-changelogs.setup-transaction.json"))
    ).toBe(false);
  });

  test("CMS-only setup never records app-version relationships", async () => {
    const { config, repo } = await fixture();

    const result = await applySetup({
      backfillStatus: "not-applicable",
      cmsAuthProven: true,
      cmsRoute: "/admin/changelog",
      cmsSurfaceProven: true,
      configDirectory: config,
      confirm: true,
      crossSurfaceVersioning: "independent",
      distribution: "cms",
      repo,
      scope: "repository",
    });
    const cmsPolicy = await readJson(join(repo, ".simple-changelogs-cms.json"));

    expect(result.status).toBe("configured");
    expect(existsSync(join(repo, ".simple-changelogs.json"))).toBe(false);
    expect(Object.hasOwn(cmsPolicy, "crossSurfaceVersioning")).toBe(false);
    expect(result.unresolvedQuestions).not.toContain(
      "cross-surface-versioning"
    );
  });

  test("non-Web distributions reject release-note environment scope", async () => {
    await Promise.all(
      (["mobile", "skill-repository"] as const).map(async (distribution) => {
        const { config, repo } = await fixture();
        const result = await applySetup({
          backfillStatus: "not-applicable",
          configDirectory: config,
          confirm: true,
          distribution,
          releaseNoteEnvironmentScope: "non-production",
          repo,
          scope: "repository",
        });

        expect(result.status).toBe("blocked");
        expect(result.errors.join(" ")).toContain(
          "applies only to full, web, and web+CMS"
        );
        expect(existsSync(join(repo, ".simple-changelogs.json"))).toBe(false);
      })
    );
  });

  test("CMS-only setup rejects release-note environment scope", async () => {
    const { config, repo } = await fixture();
    const result = await applySetup({
      backfillStatus: "not-applicable",
      cmsAuthProven: true,
      cmsRoute: "/admin/changelog",
      cmsSurfaceProven: true,
      configDirectory: config,
      confirm: true,
      distribution: "cms",
      releaseNoteEnvironmentScope: "non-production",
      repo,
      scope: "repository",
    });

    expect(result.status).toBe("blocked");
    expect(result.errors.join(" ")).toContain(
      "applies only to full, web, and web+CMS"
    );
    expect(existsSync(join(repo, ".simple-changelogs-cms.json"))).toBe(false);
  });

  test("non-product distributions reject release-note links", async () => {
    await Promise.all(
      (["cms", "skill-repository"] as const).map(async (distribution) => {
        const { config, repo } = await fixture();
        const result = await applySetup({
          backfillStatus: "not-applicable",
          cmsAuthProven: distribution === "cms",
          cmsRoute: distribution === "cms" ? "/admin/changelog" : undefined,
          cmsSurfaceProven: distribution === "cms",
          configDirectory: config,
          confirm: true,
          distribution,
          releaseNoteLinks: "when-useful",
          repo,
          scope: "repository",
        });

        expect(result.status).toBe("blocked");
        expect(result.errors.join(" ")).toContain(
          "applies only to full, web, mobile, and web+CMS"
        );
      })
    );
  });
});

test("global preference validation rejects unknown authority and repository fields", () => {
  expect(
    validateGlobalPreferences({
      developerChangelog: "required",
      newReleaseNoteSurfaces: "ask",
      profile: "solo-developer",
      repository: "/tmp/project",
      schemaVersion: 1,
      setupStyle: "recommended",
      signatures: "agent-and-timestamp",
    }).errors
  ).not.toEqual([]);
});

test("every onboarding package preserves the one-answer, plain-language contract", async () => {
  const sourceRoot = fileURLToPath(
    new URL("../../../../skills", import.meta.url)
  );
  const distributions = [
    "simple-changelogs",
    "simple-changelogs-cms",
    "simple-changelogs-mobile",
    "simple-changelogs-skill-maintainer",
    "simple-changelogs-web",
    "simple-changelogs-web-cms",
  ];

  await Promise.all(
    distributions.map(async (directory) => {
      const onboarding = await readFile(
        join(sourceRoot, directory, "references", "onboarding.md"),
        "utf8"
      );
      expect(onboarding).toContain("### One-answer recommended setup");
      expect(onboarding).toContain("Ask for exactly one response");
      expect(onboarding).toContain("Assume the owner may be configuring");
      expect(onboarding).toMatch(topologyConfirmationPattern);
      expect(onboarding).toContain(
        "Do not ask a first-time user for standing authority"
      );
      expect(onboarding).not.toContain(
        "When a release needs a release-notes page or modal"
      );
      expect(onboarding).toContain("show a compact **Here's");
      expect(onboarding).toMatch(compactReceiptChoicesPattern);
      expect(onboarding).toMatch(hiddenAuthorityExpansionPattern);
    })
  );

  const fullOnboarding = await readFile(
    join(sourceRoot, "simple-changelogs", "references", "onboarding.md"),
    "utf8"
  );
  expect(fullOnboarding).toContain("Automatic patch; ask for minor and major");
  expect(fullOnboarding).toContain("`1.5.0` to `1.5.1`");
  expect(fullOnboarding).toContain("authenticated CMS history");

  const webOnboardings = await Promise.all(
    [
      "simple-changelogs",
      "simple-changelogs-web",
      "simple-changelogs-web-cms",
    ].map((directory) =>
      readFile(
        join(sourceRoot, directory, "references", "onboarding.md"),
        "utf8"
      )
    )
  );

  for (const onboarding of webOnboardings) {
    expect(onboarding).toContain("Should I build a Release Notes page?");
    expect(onboarding).toContain(
      "building it does not automatically show it to live visitors"
    );
    expect(onboarding).toMatch(releaseNotesAudienceQuestionPattern);
    expect(onboarding).toMatch(accountPermissionsClarificationPattern);
    expect(onboarding.search(releaseNotesAudienceQuestionPattern)).toBeLessThan(
      onboarding.indexOf("How should people discover")
    );
  }
});

test("every copied distribution runs its self-contained setup helper", async () => {
  const sourceRoot = fileURLToPath(
    new URL("../../../../skills", import.meta.url)
  );
  const packageRoot = await temporaryDirectory("packages");
  const repo = await temporaryDirectory("package-repo");
  const distributions = [
    ["simple-changelogs", "full"],
    ["simple-changelogs-cms", "cms"],
    ["simple-changelogs-mobile", "mobile"],
    ["simple-changelogs-skill-maintainer", "skill-repository"],
    ["simple-changelogs-web", "web"],
    ["simple-changelogs-web-cms", "web-cms"],
  ] as const;

  const results = await Promise.all(
    distributions.map(async ([directory]) => {
      const target = join(packageRoot, directory);
      await cp(join(sourceRoot, directory), target, { recursive: true });
      const subprocess = spawn({
        cmd: [
          process.execPath,
          join(target, "scripts", "setup.ts"),
          "inspect",
          "--repo",
          repo,
          "--task-mode",
          "read",
        ],
        stderr: "pipe",
        stdout: "pipe",
      });
      const [exitCode, stdout, stderr] = await Promise.all([
        subprocess.exited,
        new Response(subprocess.stdout).text(),
        new Response(subprocess.stderr).text(),
      ]);
      return {
        directory,
        exitCode,
        result: JSON.parse(stdout) as {
          detection: { distribution: string };
        },
        stderr,
      };
    })
  );

  expect(
    results.map(({ directory, exitCode, result, stderr }) => ({
      directory,
      distribution: result.detection.distribution,
      exitCode,
      stderr,
    }))
  ).toEqual(
    distributions.map(([directory, distribution]) => ({
      directory,
      distribution,
      exitCode: 0,
      stderr: "",
    }))
  );
});

const webCmsRepoPolicy = (guidance: {
  backfillStatus: string;
  version: number;
}) => ({
  developerChangelog: "required",
  distribution: "web-cms",
  guidance,
  newReleaseNoteSurfaces: "ask",
  publicVersioning: {
    major: "ask",
    minor: "ask",
    patch: "ask",
    suggestWhenAsking: true,
  },
  schemaVersion: 1,
  signatures: "agent-and-timestamp",
});

const webCmsCmsPolicy = (guidance: {
  backfillStatus: string;
  version: number;
}) => ({
  changelogPath: "CMS_CHANGELOG.json",
  cmsSurface: { access: "authenticated-operators", route: "/admin/changelog" },
  guidance,
  newReleaseNoteSurfaces: "existing-only",
  schemaVersion: 1,
});

const writeWebCmsFixture = async (
  repo: string,
  repoGuidance: { backfillStatus: string; version: number },
  cmsGuidance: { backfillStatus: string; version: number }
): Promise<void> => {
  await writeJson(
    join(repo, ".simple-changelogs.json"),
    webCmsRepoPolicy(repoGuidance)
  );
  await writeJson(
    join(repo, ".simple-changelogs-cms.json"),
    webCmsCmsPolicy(cmsGuidance)
  );
};

describe("post-onboarding update paths", () => {
  test("surfaces a web-cms CMS-track guidance update and advances both policies on acknowledgment", async () => {
    const { config, repo } = await fixture();
    await writeWebCmsFixture(
      repo,
      { backfillStatus: "completed", version: 33 },
      { backfillStatus: "completed", version: 1 }
    );

    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web-cms",
      repo,
      taskMode: "write",
    });

    expect(inspection.guidanceUpdate).toMatchObject({
      currentVersion: 3,
      recordedVersion: 1,
    });
    // The main track is current, so the release-tag question is not asked;
    // the unanswered authoring question is.
    expect(inspection.guidanceUpdate?.questions).toEqual(["authoring-models"]);
    expect(inspection.guidanceUpdate?.changes).toEqual([
      {
        backfillRecommendation: "optional",
        kinds: ["capability", "onboarding"],
        summary:
          "CMS changelog entries may now carry curated highlights with a mechanical accounting of every underlying change.",
        version: 2,
      },
      {
        backfillRecommendation: "not-needed",
        kinds: ["capability"],
        summary:
          "Keep optional runtime activity separate from the operator changelog.",
        version: 3,
      },
    ]);

    const recorded = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web-cms",
      guidanceBackfill: "not-applicable",
      repo,
    });
    expect(recorded.status).toBe("configured");
    expect(recorded.guidanceUpdate).toBeNull();
    expect(recorded.writes.map(({ written }) => written).every(Boolean)).toBe(
      true
    );
    expect(
      existsSync(join(repo, ".simple-changelogs.setup-transaction.json"))
    ).toBe(false);

    const repoPolicy = await readJson(join(repo, ".simple-changelogs.json"));
    const cmsPolicy = await readJson(join(repo, ".simple-changelogs-cms.json"));
    expect(repoPolicy.guidance).toEqual({
      backfillStatus: "not-applicable",
      version: 33,
    });
    expect(cmsPolicy.guidance).toEqual({
      backfillStatus: "not-applicable",
      version: 3,
    });

    const after = await inspectRepository({
      configDirectory: config,
      distribution: "web-cms",
      repo,
      taskMode: "write",
    });
    expect(after.guidanceUpdate).toBeNull();
  });

  test("reports no guidance update for a web-cms repo current on both tracks", async () => {
    const { config, repo } = await fixture();
    await writeWebCmsFixture(
      repo,
      { backfillStatus: "completed", version: 33 },
      { backfillStatus: "completed", version: 3 }
    );

    const inspection = await inspectRepository({
      configDirectory: config,
      distribution: "web-cms",
      repo,
      taskMode: "write",
    });

    expect(inspection.guidanceUpdate).toBeNull();
    expect(inspection.status).toBe("already-configured");
  });

  test.each(["audit", "guidance"] as const)(
    "configured %s records refuse run-only and still allow a repository save",
    async (kind) => {
      const { config, repo } = await fixture();
      const policyPath = join(repo, ".simple-changelogs.json");
      await writeJson(policyPath, {
        developerChangelog: "required",
        distribution: "web",
        guidance: {
          backfillStatus: kind === "audit" ? "partial" : "completed",
          version: kind === "audit" ? 33 : 28,
        },
        newReleaseNoteSurfaces: "allow",
        schemaVersion: 1,
        signatures: "agent-and-timestamp",
      });
      const before = await readFile(policyPath, "utf8");
      const request = {
        ...(kind === "audit"
          ? { auditVerified: true, backfillStatus: "completed" as const }
          : { guidanceBackfill: "not-applicable" as const }),
        configDirectory: config,
        confirm: true,
        distribution: "web" as const,
        repo,
      };
      const preview = await applySetup({ ...request, scope: "run-only" });
      expect(preview.status).toBe("blocked");
      expect(preview.errors.join(" ")).toContain("run-only cannot");
      expect(preview.writes).toEqual([]);
      expect(await readFile(policyPath, "utf8")).toBe(before);
      expect(await readdir(config)).toEqual([]);

      const saved = await applySetup({ ...request, scope: "repository" });
      expect(saved.status).toBe("configured");
      expect(saved.writes).toHaveLength(1);
      expect((await readJson(policyPath)).guidance).toEqual({
        backfillStatus: kind === "audit" ? "completed" : "not-applicable",
        version: 33,
      });
    }
  );

  test("configured layout choices write only when explicitly saved", async () => {
    const { config, repo } = await fixture();
    const policyPath = join(repo, ".simple-changelogs.json");
    await writeJson(policyPath, {
      developerChangelog: "required",
      distribution: "full",
      guidance: { backfillStatus: "completed", version: 20 },
      mobileReleaseNotePlacement: "mobile-only",
      newReleaseNoteSurfaceComponents: "project-components",
      newReleaseNoteSurfaces: "allow",
      schemaVersion: 1,
      signatures: "agent-and-timestamp",
    });
    const before = await readFile(policyPath, "utf8");
    const repoNames = await readdir(repo);
    const configNames = await readdir(config);
    const preview = async (grouping: "flat" | "product-areas") => {
      const result = await applySetup({
        configDirectory: config,
        confirm: true,
        distribution: "full",
        releaseNoteGrouping: grouping,
        repo,
        scope: "run-only",
        setupStyle: "customized",
      });
      expect(result.status).toBe("run-only");
      expect(result.selection.releaseNoteGrouping).toBe(grouping);
      expect(result.selection.scope).toBe("run-only");
      expect(result.ownerWriteReceipt?.written).not.toBe(true);
      expect(result.writes).toEqual([]);
      expect(await readFile(policyPath, "utf8")).toBe(before);
      expect(await readdir(repo)).toEqual(repoNames);
      expect(await readdir(config)).toEqual(configNames);
    };
    await preview("flat");
    await preview("product-areas");

    const saved = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "full",
      releaseNoteGrouping: "product-areas",
      repo,
      scope: "repository",
      setupStyle: "customized",
    });
    expect(saved.status).toBe("configured");
    expect(saved.ownerWriteReceipt?.written).toBe(true);
    expect(await readJson(policyPath)).toEqual({
      ...JSON.parse(before),
      releaseNoteGrouping: "product-areas",
    });
  });

  test("identical contextual preferences re-run reports already-configured without confirmation or rewrite", async () => {
    const { config, repo } = await fixture();
    await applySetup(recommendedOptions(repo, config));
    const policyPath = join(repo, ".simple-changelogs.json");
    const before = await readFile(policyPath, "utf8");

    const rerun = await applySetup({
      configDirectory: config,
      distribution: "web",
      publicVersionMajor: "ask",
      publicVersionMinor: "ask",
      publicVersionPatch: "ask",
      repo,
    });

    expect(rerun.status).toBe("already-configured");
    expect(rerun.summary).toBe(
      "Repository policy already records the selected contextual preferences."
    );
    expect(await readFile(policyPath, "utf8")).toBe(before);
    expect(
      existsSync(join(repo, ".simple-changelogs.setup-transaction.json"))
    ).toBe(false);
  });

  test("web-cms audit completion updates both policy files and cleans up the transaction marker", async () => {
    const { config, repo } = await fixture();
    await writeWebCmsFixture(
      repo,
      { backfillStatus: "partial", version: 20 },
      { backfillStatus: "partial", version: 1 }
    );

    const completed = await applySetup({
      auditVerified: true,
      backfillStatus: "completed",
      configDirectory: config,
      confirm: true,
      distribution: "web-cms",
      repo,
    });

    expect(completed.status).toBe("configured");
    expect(completed.writes).toHaveLength(2);
    expect(
      existsSync(join(repo, ".simple-changelogs.setup-transaction.json"))
    ).toBe(false);
    const repoPolicy = await readJson(join(repo, ".simple-changelogs.json"));
    const cmsPolicy = await readJson(join(repo, ".simple-changelogs-cms.json"));
    expect(repoPolicy.guidance).toEqual({
      backfillStatus: "completed",
      version: 20,
    });
    expect(cmsPolicy.guidance).toEqual({
      backfillStatus: "completed",
      version: 1,
    });
  });

  test("contextual preference updates clean up the transaction marker", async () => {
    const { config, repo } = await fixture();
    await applySetup(recommendedOptions(repo, config));

    const changed = await applySetup({
      configDirectory: config,
      confirm: true,
      distribution: "web",
      majorReleaseNaming: "version-only",
      repo,
    });

    expect(changed.status).toBe("configured");
    expect(
      existsSync(join(repo, ".simple-changelogs.setup-transaction.json"))
    ).toBe(false);
    const policy = await readJson(join(repo, ".simple-changelogs.json"));
    expect(policy.majorReleaseNaming).toBe("version-only");
  });
});
