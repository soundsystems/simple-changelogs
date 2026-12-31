# Recent activity: optional CMS companion

Only when explicitly requested, design and test this capability in the host application. Never enable it during changelog setup. Release history explains product changes; **Recent activity** answers “who changed this content and can I restore it?” Never write events to Git, a changelog, public feed, analytics, or a build artifact. Installing this skill provides guidance and a pure restore planner, not durable storage, a route, or permission to deploy.

## Choose the scope once per site

When setting up CMS capabilities or when the owner asks, offer the choices below. For an existing site show its current mode. Only an explicit choice changes it. Record the choice in the host’s reviewed, server-only configuration, not the release-note policy. No opt-in carries to another site. Use the exported activityOptions and activityFeatures in the planner. Treat unknown modes as off.

- **Off (less usage/tokens)**: no new capture, routes or restores.
- **Log only**: capture successful operations privately, with no new UI.
- **Log + private activity page (more usage/tokens)**: also build the protected list, item details, comparisons and filters. No restore endpoint.
- **Page + Undo (most usage/tokens)**: also provide preview and guarded confirmation for eligible actions.

These are relative implementation costs, not billing estimates or per-save AI calls. Apply the same short cost hints when offering other UI work. Enforce permissions at the server, including direct URLs and mutations. Keep an unavailable feature off until its dependencies pass. Downgrading hides controls immediately without erasing retained data. Existing evidence import is a separate reviewed operation. Verify a real reversible workflow before expanding a rollout.

## Inventory before implementation

Trace every write path (including scripts, APIs, imports, background jobs and autosaves) to its canonical store and readers. Produce a coverage table with action, actor source, transaction boundary, affected fields, dependencies, permission, inverse, expiry and test. Mark unsupported paths explicitly. No silent gaps.

| Action | What can be restored | Required checks |
| --- | --- | --- |
| Upload, replace, rotate, crop, video, poster, alt text, caption | Restore a version or just the changed framing fields. Undo upload moves the new item to Trash. | Preserve originals and derivatives, independent device crops, references and processing status. |
| Collections, menus, moves, bulk imports and reorder | Restore membership, cover or relative order using stable IDs and neighboring anchors. | Preview the group and individual independent items. Block on missing neighbors, invalid order or reused IDs. |
| Pages, entries, drafts, translations and metadata | Restore changed fields into a draft, preserving later unrelated edits. | Compare locale and field revisions, validate references and unique slugs. Sanitize previews. |
| Publish, unpublish, schedule and cancel | Prepare prior visibility or schedule as a new reviewed transition. | Require current publishing authority and confirmation; do not replay notifications, revive elapsed schedules or overwrite a newer publication. |
| Appearance, navigation, SEO and safe preferences | Restore allowlisted fields only. | Validate current schema, links and impact. Privileged actions require fresh permission. |
| Trash and restore | Recover retained version with dependent files and prior placement when valid. | Check destination, ownership, accessible originals, slug collisions and live references. |
| Email, exports, third-party sends, billing, access, credentials, permanent erasure | History only, with a reason and any safe next step. | Never replay side effects or log secrets, recipients, private payloads or signed URLs. |

## Server record and restore

- Use authenticated tenant-scoped reads and writes. Record server time in UTC, stable event, operation and target IDs, request ID, verified principal, source, action, actor-safe summary, versions, visibility, changed field names and restore deadline. Keep snapshots private and encrypted, referenced by opaque IDs. A shared login identifies an account, not a person or an assistant. Never infer an assistant from text. Mask sensitive values at capture and display.
- Append a successful event atomically with the content mutation. Bind idempotency to tenant, principal, operation and payload; return the same receipt on identical retries and reject changed input. Group a batch under one event with per-item results. Record failed attempts separately without claiming success. For external stores stage immutable versions, commit references and an outbox, reconcile retries and quarantine orphans. If atomic recovery cannot be guaranteed mark the action history only. Never delete a live asset first.
- Default to 30 days from commit, exclusive at expiry. Preview using scripts/lib/recent-activity.ts with trusted server metadata only. Resolve IDs from the original event, never client-supplied patch paths. Check both current values and per-field monotonic revisions so a change away and back conflicts. Treat coupled fields as a single unit. A conflict blocks the selection; an operator can explicitly select a smaller independent set and preview again.
- Bind confirmation to actor, tenant, event, selected IDs, expected revisions and expiry. Recheck all guards under lock at commit. Apply the inverse only to selected fields, using conditional writes. Abort the whole selection on mismatch. A restore appends its own event linked to the source, with its own inverse. Never rewrite history or extend the original deadline. Keep a file while any live reference, unexpired restore, legal hold or pending job needs it. Garbage collection needs separate authorization, a dry run, a final reference check and an audit receipt. Honor privacy erasure and retention limits.
- Revalidate affected pages after commit. Verify the public result as a visitor, not from the editor alone. Distinguish saved, awaiting publication, live, and failed refresh. Do not retry an uncertain mutation without reconciling its receipt.

## Operator experience and acceptance

Offer a protected chronological list and per-item history. Filter by actor, date, content type, action, status and collection. Example: **Edited 12 photos in Brunch** → compare two thumbnails or a readable field diff → **Restore framing only** → preview effects, conflicts and exact deadline → confirm. Show actual account, timestamp, changed targets, active filters and safe deep links. Give disabled actions a reason. Include keyboard navigation, focus return, screen-reader summaries, mobile layout, loading, empty and retry states.

Use synthetic fixtures. Test each inventory row, anonymous and cross-tenant denial, role revocation after preview, shared accounts, expired links, concurrent writes, retries, missing assets, grouped conflicts, time zones, partial remote failure, restore of a restore and safe cleanup. Verify no public data leakage. Rehearse migrations and rollback on an isolated copy. Require separate approval before changing live storage, routes, retention or publication. Do not claim historical recovery before capture began.

## Backfill and media details

Inventory authorized server revisions, database history, immutable asset versions, backups and existing audit events. Use read-only access first. Map stable IDs, time zones and trustworthy actor metadata. A file timestamp, a current row or a difference between backups is not proof of who acted or when. Show observations as **Snapshot** with capture date. Show gaps and unknown actors explicitly. Never derive missing crops from image pixels.

Use previewBackfill in the companion module with validated, allowlisted metadata and a digest of the original normalized evidence, excluding import time. Dry-run counts and conflicts first. Deduplicate within and across runs by tenant, source, record and revision. Quarantine contradictory evidence, reconcile overlapping sources and avoid double counting. Confirm the selected import before writing; use a transactional unique key, checkpoint and private import receipt. Never replay mutations or overwrite live records. Historical rows are read-only by default. A separate verified inverse requires an exact predecessor, current revision chain, retained dependencies and original commit time within the original window. Import must never restart that window.

For media, capture intrinsic dimensions, display size, aspect ratio, fit, crop box, focal point, zoom, rotation, device override and inheritance state, with units and original asset revision. Group slider drags at save, keep each device transform coherent and distinguish removing an override from setting a default value. Preview before/after at the same viewport. Never overwrite the only original.
