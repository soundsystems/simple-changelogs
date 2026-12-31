// Pure planning only. Call inside a tenant-authorized adapter; never return
// snapshot references to the browser or accept client-supplied event records.
const windowMs = 30 * 24 * 60 * 60 * 1000;
const valid = (s: string) => typeof s === "string" && s.trim().length > 0;
const time = (n: number) => Number.isSafeInteger(n) && n >= 0;

export const activityOptions = [
  { id: "off", label: "Off (less usage/tokens)" },
  { id: "log", label: "Log only" },
  { id: "page", label: "Log + private activity page (more usage/tokens)" },
  { id: "undo", label: "Page + Undo (most usage/tokens)" },
] as const;
export type ActivityMode = (typeof activityOptions)[number]["id"];

// Site policy controls capability, not user authorization. A missing or
// unrecognized policy must never expose a new route or allow a mutation.
export function activityFeatures(mode: unknown) {
  return {
    capture: mode === "log" || mode === "page" || mode === "undo",
    surface: mode === "page" || mode === "undo",
    undo: mode === "undo",
  };
}

export interface ChangeUnit {
  afterRef: string;
  afterRevision: string;
  beforeRef: string;
  // A stable ID for one independently reversible field group, not a JSON path.
  id: string;
}

export interface Activity {
  committedAt: number;
  event: string;
  mode: "restore" | "history-only";
  tenant: string;
  units: readonly ChangeUnit[];
}

interface Context {
  actor: string;
  canRestore: (unit: ChangeUnit) => boolean;
  current: (unit: ChangeUnit) => { revision: string; ref: string } | null;
  dependenciesReady: (unit: ChangeUnit) => boolean;
  mode: ActivityMode;
  now: number;
  tenant: string;
}

function checkUnit(unit: ChangeUnit, ctx: Context) {
  if (
    ![unit.id, unit.beforeRef, unit.afterRef, unit.afterRevision].every(
      valid
    ) ||
    ctx.canRestore(unit) !== true
  ) {
    return "unavailable";
  }
  const current = ctx.current(unit);
  if (
    !current ||
    current.revision !== unit.afterRevision ||
    current.ref !== unit.afterRef
  ) {
    return "conflict";
  }
  return ctx.dependenciesReady(unit) === true ? null : "dependency";
}

export function planRestore(
  record: Activity,
  selected: readonly string[],
  ctx: Context
) {
  if (
    !(
      activityFeatures(ctx.mode).undo &&
      valid(ctx.actor) &&
      valid(ctx.tenant)
    ) ||
    record.tenant !== ctx.tenant ||
    !valid(record.event) ||
    record.mode !== "restore"
  ) {
    return { ok: false, reason: "unavailable" } as const;
  }
  if (
    !(time(ctx.now) && time(record.committedAt)) ||
    record.committedAt > ctx.now ||
    ctx.now - record.committedAt >= windowMs
  ) {
    return { ok: false, reason: "expired" } as const;
  }
  const index = new Map(record.units.map((unit) => [unit.id, unit]));
  if (
    index.size !== record.units.length ||
    !selected.length ||
    new Set(selected).size !== selected.length
  ) {
    return { ok: false, reason: "selection" } as const;
  }
  const writes: {
    id: string;
    expectedRevision: string;
    expectedRef: string;
    restoreRef: string;
  }[] = [];
  for (const id of selected) {
    const unit = index.get(id);
    if (!unit) {
      return { ok: false, reason: "selection" } as const;
    }
    const reason = checkUnit(unit, ctx);
    if (reason) {
      return { ok: false, reason } as const;
    }
    writes.push({
      expectedRef: unit.afterRef,
      expectedRevision: unit.afterRevision,
      id,
      restoreRef: unit.beforeRef,
    });
  }
  return {
    actor: ctx.actor,
    expiresAt: record.committedAt + windowMs,
    ok: true,
    source: record.event,
    tenant: ctx.tenant,
    writes,
  } as const;
}

export interface Evidence {
  actor: string | null;
  // Stable digest of the allowlisted, normalized source record.
  digest: string;
  kind: "mutation" | "snapshot";
  observedAt: number;
  occurredAt: number | null;
  record: string;
  revision: string;
  source: string;
  tenant: string;
}

function invalidEvidence(r: Evidence, tenant: string, now: number) {
  return (
    !valid(tenant) ||
    r.tenant !== tenant ||
    ![r.source, r.record, r.revision, r.digest].every(valid) ||
    !time(now) ||
    !time(r.observedAt) ||
    r.observedAt > now ||
    !(r.kind === "snapshot" || r.kind === "mutation") ||
    (r.occurredAt !== null &&
      (!time(r.occurredAt) || r.occurredAt > r.observedAt))
  );
}

function observation(key: string, r: Evidence) {
  const mutation = r.kind === "mutation" && r.occurredAt !== null;
  return {
    actor: mutation && r.actor && valid(r.actor) ? r.actor : null,
    digest: r.digest,
    key,
    kind: mutation ? "mutation" : "snapshot",
    mode: "history-only" as const,
    observedAt: r.observedAt,
    occurredAt: mutation ? r.occurredAt : null,
    record: r.record,
    revision: r.revision,
    source: r.source,
  } as const;
}

export function previewBackfill(
  tenant: string,
  now: number,
  records: readonly Evidence[],
  known: ReadonlyMap<string, string>
) {
  const candidates = new Map<string, Evidence>();
  const conflicts = new Set<string>();
  let invalid = 0;
  let duplicates = 0;
  for (const r of records) {
    if (invalidEvidence(r, tenant, now)) {
      invalid += 1;
      continue;
    }
    const key = JSON.stringify([tenant, r.source, r.record, r.revision]);
    const previous = known.get(key) ?? candidates.get(key)?.digest;
    if (previous !== undefined) {
      if (previous === r.digest) {
        duplicates += 1;
      } else {
        conflicts.add(key);
      }
      continue;
    }
    candidates.set(key, r);
  }
  const rows: (Omit<Evidence, "tenant"> & {
    key: string;
    mode: "history-only";
  })[] = [];
  for (const [key, r] of candidates) {
    if (conflicts.has(key)) {
      continue;
    }
    rows.push(observation(key, r));
  }
  return { conflicts: [...conflicts], duplicates, invalid, rows };
}
