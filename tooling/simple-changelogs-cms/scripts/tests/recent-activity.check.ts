import { expect, test } from "bun:test";
import {
  type Activity,
  activityFeatures,
  activityOptions,
  type ChangeUnit,
  type Evidence,
  planRestore,
  previewBackfill,
} from "../../../../skills/simple-changelogs-cms/scripts/lib/recent-activity.ts";

const unit = {
  afterRef: "v2",
  afterRevision: "2",
  beforeRef: "v1",
  id: "media:crop",
};
const event: Activity = {
  committedAt: 1,
  event: "edit",
  mode: "restore",
  tenant: "test",
  units: [unit, { ...unit, id: "caption" }],
};
const ctx = {
  actor: "editor",
  canRestore: () => true,
  current: () => ({ ref: "v2", revision: "2" }),
  dependenciesReady: () => true,
  mode: "undo" as const,
  now: 2,
  tenant: "test",
};
const row: Evidence = {
  actor: "owner",
  digest: "abc",
  kind: "mutation",
  observedAt: 5,
  occurredAt: 4,
  record: "post",
  revision: "3",
  source: "cms",
  tenant: "test",
};
test("restore fields only, not the entire document", () => {
  for (const id of [
    "photo:dimensions",
    "photo:desktop-framing",
    "video:poster",
    "page:title",
    "collection:order",
    "post:visibility",
    "settings:appearance",
    "trash:object",
  ]) {
    const plan = planRestore(
      {
        ...event,
        units: [
          { ...unit, id },
          { ...unit, id: "caption" },
        ],
      },
      [id],
      ctx
    );
    expect(plan.ok && plan.writes).toEqual([
      { expectedRef: "v2", expectedRevision: "2", id, restoreRef: "v1" },
    ]);
  }
});
test("expiry is exclusive; reject missing permission, stale state, dependencies or identity", () => {
  for (const override of [
    { mode: "off" as const },
    { actor: "" },
    { tenant: "other" },
    { now: 0 },
    { now: 2_592_000_001 },
    { now: Number.NaN },
    { canRestore: () => false },
    { current: () => null },
    { dependenciesReady: () => false },
    { current: () => ({ ref: "v2", revision: "4" }) },
  ]) {
    expect(planRestore(event, [unit.id], { ...ctx, ...override }).ok).toBe(
      false
    );
  }
  expect(planRestore(event, [unit.id], { ...ctx, now: 2_592_000_000 }).ok).toBe(
    true
  );
  expect(
    planRestore({ ...event, mode: "history-only" }, [unit.id], ctx).ok
  ).toBe(false);
});
test("blocked batches return no writes and restores can themselves be reversed", () => {
  const stale = {
    ...ctx,
    current: (u: ChangeUnit) => (u.id === "caption" ? null : ctx.current()),
  };
  for (const selection of [
    [],
    ["unknown"],
    [unit.id, unit.id],
    [unit.id, "caption"],
  ]) {
    expect(planRestore(event, selection, stale)).not.toHaveProperty("writes");
  }
  expect(planRestore(event, [unit.id], stale).ok).toBe(true);
  const undo = planRestore(
    {
      ...event,
      event: "restore",
      units: [{ ...unit, afterRef: "v1", afterRevision: "3", beforeRef: "v2" }],
    },
    [unit.id],
    { ...ctx, current: () => ({ ref: "v1", revision: "3" }) }
  );
  expect(undo.ok && undo.writes[0]?.restoreRef).toBe("v2");
});
test("historical observations cannot become active undo or invent authors", () => {
  const result = previewBackfill(
    "test",
    6,
    [
      row,
      row,
      { ...row, tenant: "other" },
      { ...row, observedAt: 7 },
      { ...row, kind: "snapshot", revision: "4" },
      { ...row, occurredAt: null, revision: "5" },
    ],
    new Map()
  );
  expect(result.invalid).toBe(2);
  expect(result.duplicates).toBe(1);
  expect(result.rows.map((r) => [r.actor, r.occurredAt, r.mode])).toEqual([
    ["owner", 4, "history-only"],
    [null, null, "history-only"],
    [null, null, "history-only"],
  ]);
  const known = new Map(result.rows.map((r) => [r.key, r.digest]));
  expect(previewBackfill("test", 6, [row], known).rows).toHaveLength(0);
  const changed = { ...row, digest: "different" };
  for (const prior of [new Map(), known]) {
    const conflicting = previewBackfill("test", 6, [row, changed], prior);
    expect(conflicting.rows).toHaveLength(0);
    expect(conflicting.conflicts).toHaveLength(1);
  }
});

test("logging, private page and undo have independent opt-in boundaries", () => {
  expect(activityOptions.map((o) => o.id)).toEqual([
    "off",
    "log",
    "page",
    "undo",
  ]);
  expect(activityOptions[0].label).toContain("less usage/tokens");
  expect(activityOptions[2].label).toContain("more usage/tokens");
  for (const mode of [undefined, null, true, "unknown", "off"]) {
    expect(activityFeatures(mode)).toEqual({
      capture: false,
      surface: false,
      undo: false,
    });
  }
  expect(activityFeatures("log")).toEqual({
    capture: true,
    surface: false,
    undo: false,
  });
  expect(activityFeatures("page")).toEqual({
    capture: true,
    surface: true,
    undo: false,
  });
  expect(activityFeatures("undo")).toEqual({
    capture: true,
    surface: true,
    undo: true,
  });
  for (const mode of ["off", "log", "page"] as const) {
    expect(planRestore(event, [unit.id], { ...ctx, mode }).ok).toBe(false);
  }
});
