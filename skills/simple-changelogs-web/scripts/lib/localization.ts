import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  buildView,
  type Format,
  isRecord,
  type Release,
  readDocument,
  readLedger,
  readPolicy,
  type Source,
  sourceHash,
} from "./locale-policy.ts";

type Distribution =
  | "full"
  | "cms"
  | "mobile"
  | "shopify-theme"
  | "skill-repository"
  | "web"
  | "web-cms";

export const FORMATS: Record<Distribution, Format[]> = {
  cms: ["cms"],
  full: ["markdown"],
  mobile: ["markdown"],
  "shopify-theme": ["shopify"],
  "skill-repository": ["markdown"],
  web: ["markdown"],
  "web-cms": ["markdown", "cms"],
};

export async function localizationDistribution(
  scripts: string
): Promise<Distribution> {
  const marker: unknown = JSON.parse(
    await readFile(
      join(scripts, "..", "changelog-provider.json"),
      "utf8"
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return '{"distribution":"full"}';
      }
      throw error;
    })
  );
  if (
    !isRecord(marker) ||
    typeof marker.distribution !== "string" ||
    !Object.hasOwn(FORMATS, marker.distribution)
  ) {
    throw new Error("Localization requires a recognized distribution");
  }
  return marker.distribution as Distribution;
}

type Request =
  | { kind: "check" }
  | { kind: "plan" }
  | { kind: "render"; locale: string; source: string };

const SHA1 = /^[a-f0-9]{40}$/u;
const AUDIENCE: Record<Format, string> = {
  cms: "operators",
  markdown: "customers",
  shopify: "private-merchant",
};

function loadShopify(raw: string): Release[] {
  const data: unknown = JSON.parse(raw);
  if (
    !isRecord(data) ||
    data.status !== "verified-live" ||
    !isRecord(data.internal) ||
    !isRecord(data.receipt) ||
    typeof data.internal.git !== "string" ||
    !SHA1.test(data.internal.git) ||
    data.receipt.commit !== data.internal.git ||
    data.receipt.schema !== "shopify-theme-v1" ||
    data.receipt.status !== "verified-live" ||
    data.receipt.scope !== "pinned-files-only" ||
    data.receipt.liveReads !== 2 ||
    data.receipt.themeCheck !== "passed" ||
    typeof data.receipt.checkedAt !== "string" ||
    !Array.isArray(data.internal.merchantDraft) ||
    !data.internal.merchantDraft.every(
      (value) => typeof value === "string" && value.trim()
    )
  ) {
    throw new Error(
      "Expected a verified-live Shopify evidence report with merchant draft copy"
    );
  }
  const { git } = data.internal;
  return [
    {
      date: null,
      entries: data.internal.merchantDraft.map((text, index) => ({
        id: `merchant-${git}-${index + 1}`,
        text,
      })),
      id: git,
    },
  ];
}

function cmsList(id: string, field: string, strings: string[]) {
  const occurrences = new Map<string, number>();
  return strings.map((text) => {
    const key = sourceHash({ id, text });
    const repeat = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, repeat);
    return { field, id: `${id}:${field}:${key}:${repeat}`, text };
  });
}

async function loadCms(
  raw: string,
  distribution: Distribution
): Promise<Release[]> {
  // These files are only bundled by the matching distributions.
  const file = distribution === "web-cms" ? "cms-schema.ts" : "schema.ts";
  const { validateCmsChangelog } = (await import(
    join(import.meta.dir, file)
  )) as {
    validateCmsChangelog: (value: unknown) => {
      data?: {
        entries: Array<{
          changes: string[];
          date: string;
          highlights?: string[];
          id: string;
          summary: string;
          title: string;
          version?: string;
        }>;
      };
      errors: string[];
    };
  };
  const { data, errors } = validateCmsChangelog(JSON.parse(raw));
  if (!data) {
    throw new Error(errors.join("; "));
  }
  return data.entries.map((record) => ({
    date: record.date,
    entries: [
      { field: "title", id: `${record.id}:title`, text: record.title },
      { field: "summary", id: `${record.id}:summary`, text: record.summary },
      ...cmsList(record.id, "change", record.changes),
      ...cmsList(record.id, "highlight", record.highlights ?? []),
    ],
    id: record.id,
    version: record.version,
  }));
}

const REFERENCE_LINK = /^ {0,3}\[[^\]\n]+\]:[ \t]+\S/u;

async function loadMarkdown(raw: string, source: Source) {
  const parser = "changelog-parse.ts";
  const { classifyMarkdown, parseChangelog } = (await import(
    join(import.meta.dir, parser)
  )) as {
    classifyMarkdown: (markdown: string) => {
      lines: Array<{ kind: string; raw: string }>;
    };
    parseChangelog: (
      markdown: string,
      path: string
    ) => {
      diagnostics: string[];
      releases: Array<{
        date: string | null;
        entries: Array<{ sections: string[]; stableId?: string; text: string }>;
        heading: string;
        unreleased: boolean;
        version: string | null;
      }>;
      unrecognizedHeadings: string[];
    };
  };
  const parsed = parseChangelog(raw, source.path);
  if (parsed.diagnostics.length > 0 || parsed.unrecognizedHeadings.length > 0) {
    throw new Error(
      `Invalid canonical history ${source.path}: ${[
        ...parsed.diagnostics,
        ...parsed.unrecognizedHeadings,
      ].join("; ")}`
    );
  }
  const releases: Release[] = parsed.releases.map((release) => ({
    date: release.date,
    entries: release.entries.map((entry) => ({
      id: entry.stableId ?? null,
      sections: entry.sections,
      text: entry.text,
    })),
    heading: release.heading,
    id: release.unreleased
      ? "Unreleased"
      : (release.version ?? release.heading),
    version: release.version ?? undefined,
  }));
  const links = classifyMarkdown(raw)
    .lines.filter(
      ({ kind, raw: line }) => kind === "text" && REFERENCE_LINK.test(line)
    )
    .map(({ raw: line }) => line);
  return { links, releases };
}

const loadHistory = async (
  root: string,
  source: Source,
  distribution: Distribution
) => {
  const raw = await readDocument(root, source.path);
  switch (source.format) {
    case "cms":
      return { links: [], releases: await loadCms(raw, distribution) };
    case "shopify":
      return { links: [], releases: loadShopify(raw) };
    default:
      return loadMarkdown(raw, source);
  }
};

function supportedSources(sources: Source[], distribution: Distribution) {
  const formats = FORMATS[distribution];
  // A separate owning distribution may be used for another product/stream;
  // do not silently ignore a source in an owner that cannot read its format.
  const supported = sources.filter(({ format }) => formats.includes(format));
  if (supported.length === 0 || supported.length !== sources.length) {
    throw new Error(
      `Localization policy contains formats not owned by ${distribution}; select its actual history owner`
    );
  }
  return supported;
}

export function renderLocalizedMarkdown(
  releases: Array<
    Release & {
      entries: Array<Release["entries"][number] & { fallback: boolean }>;
    }
  >,
  links: string[] = []
): string {
  const parts: string[] = [];
  for (const release of releases) {
    parts.push(`## ${release.heading ?? release.id}`);
    let previous: string[] = [];
    for (const entry of release.entries) {
      const sections = entry.sections ?? [];
      let shared = 0;
      while (
        shared < sections.length &&
        sections[shared] === previous[shared]
      ) {
        shared += 1;
      }
      for (const [index, section] of sections.entries()) {
        if (index >= shared) {
          parts.push(`${"#".repeat(index + 3)} ${section}`);
        }
      }
      parts.push(entry.text);
      previous = sections;
    }
  }
  return [...parts, ...links].join("\n\n");
}

export async function localize(
  rootPath: string,
  distribution: Distribution,
  request: Request
) {
  const root = await realpath(rootPath);
  const policy = await readPolicy(root);
  if (!policy) {
    if (request.kind === "render") {
      throw new Error(
        "This repository has not configured localized release notes"
      );
    }
    return {
      enabled: false as const,
      ok: true as const,
      problems: [],
      work: [],
    };
  }
  const { sourceLocale } = policy;
  const supported = supportedSources(policy.sources, distribution);
  if (request.kind === "render") {
    const source = supported.find(({ id }) => id === request.source);
    if (!source?.locales.includes(request.locale)) {
      throw new Error("The requested source and locale are not configured");
    }
    const { releases, links } = await loadHistory(root, source, distribution);
    const ledger = await readLedger(root, source, request.locale);
    const { problems, view, work } = buildView(
      releases,
      source,
      request.locale,
      ledger,
      false
    );
    if (problems.length > 0 || work.length > 0) {
      throw new Error(
        `Cannot render incomplete locale ${request.locale}: ${problems.length} missing IDs, ${work.length} untranslated or stale notes`
      );
    }
    return {
      audience: AUDIENCE[source.format],
      enabled: true as const,
      format: source.format,
      links,
      locale: request.locale,
      ok: true as const,
      releases: view,
      source: source.id,
      sourceLocale,
    };
  }
  const groups = await Promise.all(
    supported.map(async (source) => {
      const { releases } = await loadHistory(root, source, distribution);
      const views = await Promise.all(
        source.locales.map(async (locale) => {
          const ledger = await readLedger(root, source, locale);
          return buildView(
            releases,
            source,
            locale,
            ledger,
            request.kind === "plan"
          );
        })
      );
      return {
        problems: [...new Set(views.flatMap((view) => view.problems))],
        work: views.flatMap((view) =>
          view.work.map((entry) => ({ ...entry, source: source.id }))
        ),
      };
    })
  );
  const problems = groups.flatMap((group) => group.problems);
  const work = groups.flatMap((group) => group.work);
  return {
    enabled: true as const,
    ok: problems.length === 0 && work.length === 0,
    problems,
    sourceLocale,
    work,
  };
}
