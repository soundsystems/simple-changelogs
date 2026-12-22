# Localized release notes

Use one canonical history. Opt in only for languages the existing product
surface supports. Do not localize developer history, invent a new public
surface, or rewrite old releases to add localization.

Commit `.simple-changelogs-locales.json` only after proving the source and
destination's locales. Example for Web:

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
Use private scratch files for that advisory output. Do not commit the receipt
or start another durable history. Web remains the storefront owner. This
grants no Shopify access. Set distinct source IDs for distinct histories.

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

Markdown localization needs Bun 1.3.13 or later. Keep the selected note's
list structure and canonical link destinations and titles; translate visible
link labels without changing what they open. An invalid translation is not
released even if its source hash is current.

Run `bun scripts/localize.ts check REPO` before release, and
`bun scripts/localize.ts render SOURCE LOCALE REPO` to generate structured
notes for approved destinations; Markdown owners also have `render-markdown`
with the same arguments. Render refuses missing or stale required
copy and marks source-language fallback for uncovered older notes. Markdown
output preserves accepted canonical release prose and full reference link
blocks, including continuations. In structured Markdown output, each release
has a `canonicalBlocks` array with canonical text and its `beforeEntry` position;
the `markdown` field contains the complete localized document. Keep
release dates, versions, order, destinations, and access rules canonical.
CMS output stays operator-only. Store submissions still use their own
localized fields, approval, and character limits.
