---
name: simple-changelogs-shopify
description: Check exactly which reviewed Liquid theme files reached Shopify, flag drift, and draft private merchant and maintainer notes. Use only for a selected Shopify theme, not headless sites, apps or store operations.
license: Apache-2.0
compatibility: Requires Git, Bun 1.3 or later and an already authorized Shopify CLI 5.2.3.
---

# Simple Changelogs for Shopify Themes

Current guidance version: 31

For multilingual releases, follow [localized release notes](references/localization.md).

Use one changelog-owning distribution per repository. This distribution
is a read-only Shopify evidence companion with its own private theme notes,
not a second owner of root history, versions or release tags. A headless
storefront follows its Web history. Start with `references/onboarding.md`
and `references/backfill.md`; changes are in `references/guidance-updates.md`.

Use the history owner’s existing inspection if available; this companion has no setup command.
Talk to people and other agents as `references/communication.md` says. When
inspection reports `communication.style` as `ultra-simple`, also follow its
Ultra-Simple Mode section unless asked otherwise now.

| Topic | Reference |
| --- | --- |
| Talking to people and other agents; Ultra-Simple Mode | `references/communication.md` |
| Evidence, not a release transaction | `references/release-handoff.md` |

## Start with evidence

- Ask which canonical `*.myshopify.com` store, decimal theme IDs, reviewed
  Git commit, exact code paths and previous verified receipt to use only
  where those facts are missing. Never substitute an active store, current
  checkout, matching name, timestamp or newest theme. Obtain authority for
  each target, including an explicit live read before verification.
- Use `scripts/theme.ts` from this package. It uses existing login only,
  fresh scratch directories, exact IDs and file names. It runs only
  `theme info`, `theme list`, `theme pull` and `theme check`. No credentials,
  self-login, customization, theme writes, deployment, rollback, new UI,
  notifications or scheduled monitoring. Never fetch customer, order,
  product or inventory data, runtime configuration or unreviewed paths.
- Start with an unpublished theme. Report its actual role and which
  files differ from Git. A preview is never proof of a release. A warning
  about an orphaned snippet can reflect a partial scope; check the caller
  before deciding whether the theme actually has a problem.

```sh
bun scripts/theme.ts preview STORE PREVIEW_ID PATH...
bun scripts/theme.ts compare-preview STORE PREVIEW_ID REPO COMMIT PATH...
```

## Establish the first baseline

When there is no trusted receipt for this exact scope, show the user the
intended shop, **live** theme ID, Git SHA and path set. Ask permission to
read these files twice and record a baseline only. Do not use this to
reset drift or to reconstruct a previous state. Each new scope or theme
needs separate review. Pin the digest of this separate plan at approval:

```json
{
  "operation": "baseline",
  "store": "example-qa.myshopify.com",
  "live": "222",
  "reviewed": "<full reviewed Git SHA currently expected on live>",
  "paths": ["assets/cart.js", "snippets/cart-icon.liquid"]
}
```

```sh
bun scripts/theme.ts baseline STORE LIVE_ID BASELINE.json APPROVED_PLAN_SHA256 REPO
```

Both fresh readbacks must match these Git files. Give the authorized
operator a private report of both observations with their local UTC check
completion times, target, scope and digests. Identify any failed or missing read and
unknown time. Never infer a missing observation. An `observed-baseline` is **not** a
release, historical proof, a user-facing change or upload authority.
If it fails, report the mismatch and stop. With no live authorization,
use only the authorized preview and the historical evidence workflow.

## Prepare a private plan

Use a prior trusted `verified-live` or `observed-baseline` as `baseline`,
not a receipt assembled from Git. Confirm provenance independently. A digest
detects changed bytes, not who approved them. Stop if there is no trusted
baseline. A new theme ID or scope needs a separately reviewed baseline. Before each live
check, show the operator its purpose, exact target, scope, revision, plan
digest and expected effects. Require explicit approval for that plan.
Report attempts, checks, drift, preview versus live results, rollback
reference and evidence location to that operator, including failures.
Agree on private access and retention before saving the unchanged plan
and receipts. Never put them in merchant copy or public logs. Review
every proposed outcome for secrets and personal data before use.

Example structure (placeholders only):

```json
{
  "store": "example-qa.myshopify.com",
  "preview": "111",
  "live": "222",
  "paths": ["assets/cart.js", "snippets/cart-icon.liquid"],
  "baseline": "<replace with the prior trusted receipt object>",
  "reviewed": "<full reviewed Git SHA>",
  "visible": { "assets/cart.js": "Shoppers can remove cart items on mobile." }
}
```

Use only verified outcomes from the reviewed Git diff in `visible`, keyed to
the changed path. Use `{}` for an internal-only change. Avoid jargon, names
of staff, secrets and implementation detail. Do not infer benefits from a
file name. Record the SHA-256 of the exact plan bytes during review, not
by recalculating it as part of the verification command.

## Verify only with authority

```sh
bun scripts/theme.ts verify STORE LIVE_ID PLAN.json APPROVED_PLAN_SHA256 REPO
```

Read Git objects, not working files. Scope is 1–100 existing flat Liquid,
CSS or JS paths present in both commits at the theme repository root.
Additions, deletions, renamed files, extra directories and configuration
changes are not covered. Do not narrow scope to turn a failure green.
Never claim that an entire theme was checked.

Approval must cover the verification sequence. Read preview and then live
even on preview drift. Read live again only after two exact matches. Stop
on a read error. On failure, report the ordered checks and local UTC
completion times available in `attempts` or the unverified result. A
failed attempt proves neither content nor delivery. A preflight failure
has no read time. Never treat these times as Shopify publication times.

Compare previous Git, reviewed Git, preview and live separately. Report
`previous` as not yet updated and `drift` as unknown content, not proof
of a specific editor. Missing or mismatched evidence, invalid roles,
incomplete pulls and failed checks block a receipt. Do not override a
failure or write changes back. Check warnings and demo steps separately.

Only `verified-live` with the emitted receipt proves the pinned files matched
the reviewed commit on two independent live reads and the preview. It
does not identify a publisher or prove browser behavior. In the private
handoff, keep merchant copy separate from the technical record: paths,
hashes, errors/warnings, tests actually run, outstanding demo checks and
prior commit for rollback reference only. Keep preview copy in draft. No
release page or message is published by this skill.
