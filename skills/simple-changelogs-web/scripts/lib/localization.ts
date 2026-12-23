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

const REFERENCE_LINK = /^ {0,3}\[[^\]\n]+\]:([ \t]*\S.*)?$/u;
const REFERENCE_DESTINATION = /^[ \t]*(?:<[^<>]+>|\S+)(?:[ \t]+.*)?$/u;
const REFERENCE_INLINE_TITLE = /^[ \t]*(?:<[^<>]+>|\S+)[ \t]+(["'(].*)$/u;
const REFERENCE_TITLE = /^[ \t]*(["'(])/u;
const TOP_LEVEL_BULLET = /^[-*+][ \t]+/u;
const ANOTHER_MARKDOWN_BLOCK =
  /^[ \t]*(?:[-*+][ \t]+|#{1,6}[ \t]+|\[[^\]]+\]:)/u;

interface CanonicalLine {
  kind: string;
  raw: string;
  text: string;
}
interface CanonicalMarkdown {
  lines: CanonicalLine[];
  releases: Array<{
    line: number;
    entries: number[][];
  }>;
}

const TRAILING_BACKSLASHES = /\\+$/u;

function referenceTitleEnd(
  lines: CanonicalLine[],
  titleLine: number,
  titleStart: string | undefined
): number | undefined {
  const opener = titleStart?.match(REFERENCE_TITLE)?.[1];
  if (opener && lines[titleLine]?.kind === "text") {
    const closer = opener === "(" ? ")" : opener;
    for (let index = titleLine; index < lines.length; index += 1) {
      const line = lines[index];
      if (!(line?.kind === "text" && line.text.trim())) {
        break;
      }
      const text =
        index === titleLine ? (titleStart ?? "").trim() : line.text.trimEnd();
      const backslashes =
        text.slice(0, -1).match(TRAILING_BACKSLASHES)?.[0].length ?? 0;
      if (
        (index !== titleLine || text.length > 1) &&
        text.endsWith(closer) &&
        backslashes % 2 === 0
      ) {
        return index;
      }
    }
  }
  return undefined;
}

function referenceBlockEnd(lines: CanonicalLine[], start: number): number {
  const first = lines[start];
  const reference = first?.text.match(REFERENCE_LINK);
  if (!reference || first?.kind !== "text") {
    return start - 1;
  }
  let end = start;
  if (!reference[1]?.trim()) {
    const next = lines[end + 1];
    if (
      next?.kind !== "text" ||
      ANOTHER_MARKDOWN_BLOCK.test(next.text) ||
      !REFERENCE_DESTINATION.test(next.text)
    ) {
      return start - 1;
    }
    end += 1;
  }
  const destination = end === start ? reference[1] : lines[end]?.text;
  const inlineTitle = destination?.match(REFERENCE_INLINE_TITLE)?.[1];
  const titleLine = inlineTitle ? end : end + 1;
  const titleStart = inlineTitle ?? lines[titleLine]?.text;
  return referenceTitleEnd(lines, titleLine, titleStart) ?? end;
}

function referencesIn(lines: CanonicalLine[]) {
  const links: string[] = [];
  const positions = new Set<number>();
  for (let index = 0; index < lines.length; index += 1) {
    const end = referenceBlockEnd(lines, index);
    if (end >= index) {
      links.push(
        lines
          .slice(index, end + 1)
          .map(({ raw }) => raw)
          .join("\n")
      );
      for (let line = index; line <= end; line += 1) {
        positions.add(line);
      }
      index = end;
    }
  }
  return { links, positions };
}

function noteSourceLines(
  sourceLines: number[] | undefined,
  references: Set<number>,
  lines: CanonicalLine[]
) {
  const first = sourceLines?.[0];
  const last = sourceLines?.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("Missing canonical note position");
  }
  // Only blank/comment gaps belong to a note; substantive gaps end it.
  const owned = new Set(sourceLines);
  let end = first;
  for (let index = first; index <= last; index += 1) {
    if (
      !(references.has(index) || owned.has(index)) &&
      publicLine(lines[index] as CanonicalLine).trim()
    ) {
      break;
    }
    if (owned.has(index)) {
      end = index;
    }
  }
  return Array.from(
    { length: end - first + 1 },
    (_, index) => first + index
  ).filter((index) => !references.has(index));
}

async function loadMarkdown(raw: string, source: Source) {
  const parser = "changelog-parse.ts";
  const { classifyMarkdown, parseChangelog } = (await import(
    join(import.meta.dir, parser)
  )) as {
    classifyMarkdown: (markdown: string) => {
      lines: CanonicalLine[];
    };
    parseChangelog: (
      markdown: string,
      path: string,
      grouping: undefined,
      options: { includeSourceLines: boolean }
    ) => {
      diagnostics: string[];
      releases: Array<{
        date: string | null;
        entries: Array<{
          sections: string[];
          sourceLines?: number[];
          stableId?: string;
        }>;
        sourceLine?: number;
        heading: string;
        unreleased: boolean;
        version: string | null;
      }>;
      unrecognizedHeadings: string[];
    };
  };
  const { lines } = classifyMarkdown(raw);
  const { links, positions } = referencesIn(lines);
  const canonicalNotes = lines
    .map(({ raw: line }, index) => (positions.has(index) ? "" : line))
    .join("\n");
  const parsed = parseChangelog(canonicalNotes, source.path, undefined, {
    includeSourceLines: true,
  });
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
      text: noteSourceLines(entry.sourceLines, positions, lines)
        .map((index) => publicLine(lines[index] as CanonicalLine))
        .join("\n"),
    })),
    heading: release.heading,
    id: release.unreleased
      ? "Unreleased"
      : (release.version ?? release.heading),
    version: release.version ?? undefined,
  }));
  const markdown: CanonicalMarkdown = {
    lines,
    releases: parsed.releases.map((release) => {
      if (release.sourceLine === undefined) {
        throw new Error("Missing canonical release position");
      }
      return {
        entries: release.entries.map(({ sourceLines }) =>
          noteSourceLines(sourceLines, positions, lines)
        ),
        line: release.sourceLine,
      };
    }),
  };
  return { links, markdown, releases };
}

const loadHistory = async (
  root: string,
  source: Source,
  distribution: Distribution
): Promise<{
  links: string[];
  markdown?: CanonicalMarkdown;
  releases: Release[];
}> => {
  const raw = await readDocument(root, source.path);
  switch (source.format) {
    case "cms":
      return {
        links: [],
        releases: await loadCms(raw, distribution),
      };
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

type LocalizedRelease = Release & {
  entries: Array<Release["entries"][number] & { fallback: boolean }>;
};

const structureToken = (type: string, children: string, detail?: unknown) =>
  JSON.stringify([type, detail ?? null, children]);

function markdownStructure(source: string) {
  const bunMarkdown = globalThis.Bun?.markdown;
  if (!bunMarkdown?.render) {
    throw new Error(
      "Markdown localization validation requires Bun 1.3.13 or newer"
    );
  }
  return bunMarkdown.render(source, {
    blockquote: (children) => structureToken("quote", children),
    code: (children, meta) => structureToken("code", children, meta?.language),
    codespan: (children) => structureToken("code-span", children),
    heading: (children, { level }) =>
      structureToken("heading", children, level),
    hr: () => structureToken("rule", ""),
    html: (children) => structureToken("html", children),
    image: (children, { src, title }) =>
      structureToken("image", children, [src, title]),
    link: (children, { href, title }) =>
      structureToken("link", children, [href, title]),
    list: (children, { depth, ordered, start }) =>
      structureToken("list", children, [depth, ordered, start]),
    listItem: (children, { checked, depth, ordered }) =>
      structureToken("item", children, [depth, ordered, checked]),
    paragraph: (children) => structureToken("paragraph", children),
    table: (children) => structureToken("table", children),
    td: (children) => structureToken("cell", children),
    text: () => "",
    th: (children) => structureToken("header-cell", children),
    tr: (children) => structureToken("row", children),
  });
}

function markdownNote(entry: LocalizedRelease["entries"][number]) {
  const text = entry.text.trim();
  return TOP_LEVEL_BULLET.test(text) ? text : `- ${text}`;
}

function noteReplacement(
  entry: LocalizedRelease["entries"][number],
  positions: number[],
  first: number
) {
  const hasDefinition =
    positions.length !== (positions.at(-1) ?? first) - first + 1;
  return markdownNote(entry) + (hasDefinition ? "\n" : "");
}

function verifyNote(
  source: Release["entries"][number],
  entry: LocalizedRelease["entries"][number],
  links: string[],
  problems: string[]
) {
  if (entry.fallback) {
    return;
  }
  const refs = links.join("\n");
  if (
    markdownStructure(`${source.text}\n\n${refs}`) !==
    markdownStructure(`${markdownNote(entry)}\n\n${refs}`)
  ) {
    problems.push(
      `${entry.id ?? "note"}: translation must preserve Markdown structure and link destinations`
    );
  }
}

function publicLine(line: CanonicalLine): string {
  if (line.kind === "comment") {
    return "";
  }
  return line.kind === "code" ? line.raw : line.text;
}

function reconstructedMarkdown(
  source: CanonicalMarkdown,
  canonical: Release[],
  view: LocalizedRelease[],
  links: string[],
  problems: string[]
) {
  const render: Array<string | null> = source.lines.map(publicLine);
  for (const [releaseIndex, release] of source.releases.entries()) {
    const expected = canonical[releaseIndex];
    const actual = view[releaseIndex];
    if (!(expected && actual)) {
      throw new Error("Mismatched canonical release position");
    }
    for (const [entryIndex, positions] of release.entries.entries()) {
      const entry = actual.entries[entryIndex];
      const original = expected.entries[entryIndex];
      const [first, ...rest] = positions;
      if (!(entry && original) || first === undefined) {
        throw new Error("Mismatched canonical note position");
      }
      verifyNote(original, entry, links, problems);
      if (entry.fallback) {
        continue;
      }
      render[first] = noteReplacement(entry, positions, first);
      for (const position of rest) {
        render[position] = null;
      }
    }
  }
  const localized = render.filter((line) => line !== null).join("\n");
  if (
    problems.length === 0 &&
    markdownStructure(source.lines.map(publicLine).join("\n")) !==
      markdownStructure(localized)
  ) {
    problems.push(
      "Localized document changes canonical Markdown structure or link destinations"
    );
  }
  return localized;
}

function structuredMarkdownBlocks(
  source: CanonicalMarkdown,
  view: LocalizedRelease[]
) {
  return view.map((release, index) => {
    const template = source.releases[index];
    if (!template) {
      throw new Error("Mismatched canonical release position");
    }
    const end = source.releases[index + 1]?.line ?? source.lines.length;
    const entryLines = new Set(template.entries.flat());
    const canonicalBlocks: Array<{ beforeEntry: number; text: string }> = [];
    let pending: string[] = [];
    let beforeEntry = 0;
    function flush() {
      const text = pending.join("\n").trim();
      if (text) {
        canonicalBlocks.push({ beforeEntry, text });
      }
      pending = [];
    }
    const start = template.line + 1;
    for (const [offset, line] of source.lines.slice(start, end).entries()) {
      const lineIndex = start + offset;
      if (lineIndex === template.entries[beforeEntry]?.[0]) {
        flush();
        beforeEntry += 1;
      }
      if (!entryLines.has(lineIndex)) {
        pending.push(publicLine(line));
      }
    }
    flush();
    return { ...release, canonicalBlocks };
  });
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
    const { releases, links, markdown } = await loadHistory(
      root,
      source,
      distribution
    );
    const ledger = await readLedger(root, source, request.locale);
    const { problems, view, work } = buildView(
      releases,
      source,
      request.locale,
      ledger,
      false
    );
    const renderedMarkdown = markdown
      ? reconstructedMarkdown(markdown, releases, view, links, problems)
      : undefined;
    if (problems.length > 0 || work.length > 0) {
      throw new Error(
        `Cannot render incomplete locale ${request.locale}: ${problems.length} Markdown or source problems, ${work.length} untranslated or stale notes`
      );
    }
    return {
      audience: AUDIENCE[source.format],
      enabled: true as const,
      format: source.format,
      links,
      locale: request.locale,
      ok: true as const,
      releases: markdown ? structuredMarkdownBlocks(markdown, view) : view,
      ...(renderedMarkdown === undefined ? {} : { markdown: renderedMarkdown }),
      source: source.id,
      sourceLocale,
    };
  }
  const groups = await Promise.all(
    supported.map(async (source) => {
      const { releases, links, markdown } = await loadHistory(
        root,
        source,
        distribution
      );
      const views = await Promise.all(
        source.locales.map(async (locale) => {
          const ledger = await readLedger(root, source, locale);
          const result = buildView(
            releases,
            source,
            locale,
            ledger,
            request.kind === "plan"
          );
          if (markdown) {
            reconstructedMarkdown(
              markdown,
              releases,
              result.view,
              links,
              result.problems
            );
          }
          return result;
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
