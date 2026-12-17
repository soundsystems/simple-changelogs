import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

export const LOCALE_POLICY = ".simple-changelogs-locales.json";
const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u;
const LOCALE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/iu;
const SHA = /^[a-f0-9]{64}$/u;
const PATH_PART = /^[a-z0-9_.-]+$/iu;
const POLICY_FORMATS = ["markdown", "cms", "shopify"] as const;

export type Format = (typeof POLICY_FORMATS)[number];
export interface Source {
  after?: string;
  format: Format;
  id: string;
  locales: string[];
  path: string;
}
export interface Policy {
  sourceLocale: string;
  sources: Source[];
}
export interface Entry {
  field?: string;
  id: string | null;
  sections?: string[];
  text: string;
}
export interface Release {
  date: string | null;
  entries: Entry[];
  heading?: string;
  id: string;
  version?: string;
}
interface Translation {
  by: "human" | "agent";
  sourceHash: string;
  text: string;
}
export type Status = "current" | "missing" | "stale" | "stale-human";
export interface Work {
  by?: Translation["by"];
  id: string;
  locale: string;
  release: string;
  sourceHash: string;
  status: Status;
  text?: string;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const keys = (record: Record<string, unknown>, allowed: string[]) =>
  Object.keys(record).every((key) => allowed.includes(key));

const isLocale = (value: unknown): value is string => {
  if (typeof value !== "string" || !LOCALE.test(value)) {
    return false;
  }
  try {
    return Intl.getCanonicalLocales(value)[0] === value;
  } catch {
    return false;
  }
};

const isRepoPath = (value: unknown): value is string =>
  typeof value === "string" &&
  value
    .split("/")
    .every((part) => PATH_PART.test(part) && part !== "." && part !== "..");

const isLocales = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(isLocale) &&
  new Set(value).size === value.length;

async function readScoped(root: string, path: string, optional: boolean) {
  if (!isRepoPath(path)) {
    throw new Error("Locale input must use a repository-relative path");
  }
  const fullPath = join(root, path);
  try {
    const actual = await realpath(fullPath);
    const inside = relative(root, actual);
    if (
      isAbsolute(inside) ||
      inside === ".." ||
      inside.startsWith(`..${sep}`)
    ) {
      throw new Error(`Locale input escapes repository: ${path}`);
    }
    return await readFile(actual, "utf8");
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export async function readDocument(root: string, path: string) {
  return (await readScoped(root, path, false)) as string;
}

function parseSource(value: unknown, sourceLocale: string): Source {
  if (
    !(
      isRecord(value) &&
      keys(value, ["id", "format", "path", "locales", "after"])
    ) ||
    typeof value.id !== "string" ||
    !SLUG.test(value.id) ||
    typeof value.format !== "string" ||
    !POLICY_FORMATS.includes(value.format as Format) ||
    !isRepoPath(value.path) ||
    !isLocales(value.locales) ||
    value.locales.includes(sourceLocale) ||
    (value.after !== undefined &&
      (typeof value.after !== "string" || !value.after.trim()))
  ) {
    throw new Error("Invalid localization source, format, path, or locales");
  }
  const last = value.path.split("/").at(-1)?.toLowerCase();
  if (
    (value.format === "markdown" &&
      (!last?.endsWith(".md") ||
        last.includes("developer") ||
        value.after === "Unreleased")) ||
    (value.format !== "markdown" && !last?.endsWith(".json")) ||
    (value.format === "shopify" && value.after !== undefined)
  ) {
    throw new Error(
      "Localization accepts customer notes or explicitly scoped operator/merchant notes, not developer history"
    );
  }
  return value as unknown as Source;
}

export async function readPolicy(root: string): Promise<Policy | null> {
  const raw = await readScoped(root, LOCALE_POLICY, true);
  if (raw === null) {
    return null;
  }
  const value: unknown = JSON.parse(raw);
  if (
    !(
      isRecord(value) &&
      keys(value, ["schemaVersion", "sourceLocale", "sources"])
    ) ||
    value.schemaVersion !== 1 ||
    !isLocale(value.sourceLocale) ||
    !Array.isArray(value.sources) ||
    value.sources.length === 0
  ) {
    throw new Error(`Invalid ${LOCALE_POLICY}`);
  }
  const { sourceLocale } = value;
  const sources = value.sources.map((entry) =>
    parseSource(entry, sourceLocale)
  );
  if (new Set(sources.map(({ id }) => id)).size !== sources.length) {
    throw new Error("Duplicate localization source id");
  }
  return { sourceLocale, sources };
}

function parseTranslation(
  value: unknown,
  path: string,
  id: string
): Translation {
  if (
    !(isRecord(value) && keys(value, ["by", "sourceHash", "text"])) ||
    (value.by !== "human" && value.by !== "agent") ||
    typeof value.sourceHash !== "string" ||
    !SHA.test(value.sourceHash) ||
    typeof value.text !== "string" ||
    !value.text.trim()
  ) {
    throw new Error(`Invalid translation for ${id} in ${path}`);
  }
  return { by: value.by, sourceHash: value.sourceHash, text: value.text };
}

export async function readLedger(root: string, source: Source, locale: string) {
  const path = `.simple-changelogs-locales/${source.id}/${locale}.json`;
  const raw = await readScoped(root, path, true);
  if (raw === null) {
    return new Map<string, Translation>();
  }
  const ledger: unknown = JSON.parse(raw);
  if (
    !(isRecord(ledger) && keys(ledger, ["schemaVersion", "entries"])) ||
    ledger.schemaVersion !== 1 ||
    !isRecord(ledger.entries)
  ) {
    throw new Error(`Invalid translation ledger ${path}`);
  }
  return new Map(
    Object.entries(ledger.entries).map(([id, value]) => [
      id,
      parseTranslation(value, path, id),
    ])
  );
}

export function sourceHash(entry: Entry) {
  return createHash("sha256")
    .update(entry.text.replaceAll("\r\n", "\n").normalize("NFC"))
    .digest("hex");
}

function translationStatus(
  record: Translation | undefined,
  hash: string
): Status {
  if (!record) {
    return "missing";
  }
  if (record.sourceHash === hash) {
    return "current";
  }
  return record.by === "human" ? "stale-human" : "stale";
}

function recordIdentity(
  entry: Entry,
  source: string,
  release: string,
  required: boolean,
  seen: Set<string>,
  problems: string[]
) {
  const { id } = entry;
  if (id === null) {
    if (required) {
      problems.push(`${source} ${release}: missing stable note ID`);
    }
    return null;
  }
  if (seen.has(id)) {
    throw new Error(`Duplicate stable note ID ${id} in ${source}`);
  }
  seen.add(id);
  return id;
}

export function buildView(
  releases: Release[],
  source: Source,
  locale: string,
  ledger: Map<string, Translation>,
  includeText: boolean
) {
  const { after } = source;
  const boundary =
    after === undefined
      ? releases.length
      : releases.findIndex(({ id }) => id === after);
  if (
    boundary === -1 ||
    (after !== undefined &&
      releases.filter(({ id }) => id === after).length !== 1)
  ) {
    throw new Error(
      `Missing or ambiguous localization baseline ${after} in ${source.id}`
    );
  }
  const seen = new Set<string>();
  const work: Work[] = [];
  const problems: string[] = [];
  const view = releases.map((release, index) => ({
    ...release,
    entries: release.entries.map((entry) => {
      const id = recordIdentity(
        entry,
        source.id,
        release.id,
        index < boundary,
        seen,
        problems
      );
      const hash = sourceHash(entry);
      const record = id === null ? undefined : ledger.get(id);
      const status = translationStatus(record, hash);
      if (id !== null && status !== "current" && index < boundary) {
        work.push({
          by: record?.by,
          id,
          locale,
          release: release.id,
          sourceHash: hash,
          status,
          ...(includeText ? { text: entry.text } : {}),
        });
      }
      return {
        ...entry,
        fallback: status !== "current",
        text: status === "current" && record ? record.text : entry.text,
      };
    }),
  }));
  return { problems, view, work };
}
