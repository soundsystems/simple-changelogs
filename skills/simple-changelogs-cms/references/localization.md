# Localized release notes

Keep one canonical history. Use only supported destination locales; do not
translate developer history, add public surfaces, or rewrite old releases.
Verify source and destination before committing `.simple-changelogs-locales.json`:

```json
{
  "schemaVersion": 1,
  "sourceLocale": "en",
  "sources": [
    {
      "id": "web",
      "format": "markdown",
      "path": "CHANGELOG.md",
      "after": "1.12.0",
      "locales": ["es", "fr-CA"]
    }
  ]
}
```

Full, Mobile, Web and Skill Maintainer use `markdown` for the reader-facing
history; Web+CMS can additionally use `cms`. CMS-only uses `cms` for its
operator JSON, with `after` pointing to a CMS entry ID, not a version. Shopify
uses `shopify` only for an authorized, saved `verified-live` evidence report.
Keep Shopify receipts and advisory output in private scratch. No new history
or Shopify access; Web owns storefront history. Use unique source IDs.

`after` excludes that exact canonical release and earlier from translation
coverage, not from output. Omit it only for a new history or approved backfill.
On each newly covered top-level Markdown bullet, add one unique, persistent
first-line marker: `<!-- simple-changelogs-id: catalog-filters -->`. Keep that
ID across text edits and promotion out of Unreleased. Do not add markers to
closed releases unless historical backfill was approved. CMS uses its
canonical entry ID plus field, and fingerprints list items so reordering
does not require retranslating them. Shopify uses receipt commit/position.

Run `bun scripts/localize.ts plan REPO` during ordinary authoring and release
preparation. Translate only listed missing/stale items; no service call is
implicit. Preserve names, links, meaning and Markdown structure. Leave
`stale-human` copy intact until its owner resolves it. Store text under its
stable ID in `.simple-changelogs-locales/SOURCE/LOCALE.json`:

```json
{
  "schemaVersion": 1,
  "entries": {
    "catalog-filters": {
      "by": "agent",
      "sourceHash": "<exact sourceHash from plan>",
      "text": "- Filtra el catálogo."
    }
  }
}
```

Markdown needs Bun 1.3.13+. Keep list structure and link destinations/titles;
visible link labels can change. A current hash does not excuse invalid Markdown.

Run `bun scripts/localize.ts check REPO` before release, and
`bun scripts/localize.ts render SOURCE LOCALE REPO` to generate structured
notes for approved destinations; Markdown owners also have `render-markdown`
with the same arguments. Render refuses missing or stale required
copy and marks fallback for older notes. It preserves Markdown prose and
reference definitions, including continuations. JSON provides per-release
`canonicalBlocks` (text and `beforeEntry`) and the complete `markdown`.
Preserve dates, versions, order, destinations, and access. CMS stays internal;
stores retain their own localized fields, approval and limits.
