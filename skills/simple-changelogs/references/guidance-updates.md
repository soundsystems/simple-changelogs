# Guidance Updates

Explain updates before audits. Entries grant no edit rights.
Prompts stop once a disposition is recorded. Until then,
an unanswered prompt records nothing and may recur.

## Contents

- Guidance 1 to 24
- Guidance 25
- Guidance 26
- Guidance 27
- Guidance 28
- Guidance 29
- Guidance 30
- Guidance 31
- Guidance 32
- Guidance 33

## Guidance 1 to 24

See `CHANGELOG.md` for full history.

<!-- simple-changelogs-guidance-update version="16" kinds="capability,behavior,onboarding" backfill="not-needed" summary="Update checks now explain new capabilities, assess backfill relevance, and offer detailed skill release notes." -->
<!-- simple-changelogs-guidance-update version="17" kinds="capability,behavior,onboarding" backfill="not-needed" summary="Setup now inventories and verifies real product surfaces before saving destination choices, and full repositories can keep mobile history in app stores only." -->
<!-- simple-changelogs-guidance-update version="18" kinds="behavior,onboarding" backfill="not-needed" summary="Recommended setup now uses progressive confirmation receipts, evidence-relevant questions, and separate source-revision and distribution-guidance identity." -->
<!-- simple-changelogs-guidance-update version="19" kinds="behavior,onboarding" backfill="not-needed" summary="Release notes now group related bullets by product area by default, onboarding confirms stable-major naming, and patch releases use one flat Bug Fixes & Improvements section." -->
<!-- simple-changelogs-guidance-update version="20" kinds="capability,onboarding" backfill="optional" summary="A bundled read-only query CLI now lists releases, shows one release, filters entries, and lint-checks changelog structure. Curated public release notes can now derive RELEASE_NOTES.md from the changelog." -->
<!-- simple-changelogs-guidance-update version="21" kinds="behavior" backfill="optional" summary="Reconciliation now keeps one empty Unreleased heading so later merges cannot land in the newest release." -->
<!-- simple-changelogs-guidance-update version="22" kinds="capability,onboarding" backfill="not-needed" summary="Apps that release separately can now share one version number, so an app that is behind catches up to the latest release number." -->
<!-- simple-changelogs-guidance-update version="23" kinds="behavior" backfill="not-needed" summary="New changelog entries and release-note lines now avoid em-dashes, and setup and update choices read as Choice (Recommended): consequence." -->
<!-- simple-changelogs-guidance-update version="24" kinds="behavior" backfill="not-needed" summary="Mobile test builds now include saved reusable tester instructions, and production App Store and Google Play notes have explicit field, locale, length, and publication rules; new or edited notes use no em dashes unless explicitly requested." -->

<!-- simple-changelogs-guidance-update version="25" kinds="capability,onboarding" backfill="not-needed" summary="Each release can now get a Git tag: Simple Changelogs names it in the release receipt, and Simple Changes 0.27.0 or later creates and pushes it. This update asks once how releases should be tagged." -->
## Guidance 25

Ask **Should each release get a Git tag?** once. Mirror local tags or
recommend none when release tooling owns them. Simple Changelogs names a tag
in receipt v4; Simple Changes 0.27.0+ pushes it for approved releases only.
No answer records nothing. No historical tags or backfill.

<!-- simple-changelogs-guidance-update version="26" kinds="capability,behavior,onboarding" backfill="not-needed" summary="You can now choose which model writes release notes in each coding agent you use; the preference guides delegation, entries are still signed by the model that wrote them, and this update asks once. Agents also read changelogs through query.ts instead of whole files, query.ts gaps lists merges since the last release tag without an entry, query.ts check enforces App Store and Google Play note limits, and scripts/handoff.ts computes release receipts." -->
## Guidance 26

Ask **Which coding agents do you use?** until a valid authoring sidecar
exists. Preferences never authorize actions; sign as the actual writer.
Use `query.ts` for targeted reads, gaps and store length checks, and
`handoff.ts` to assemble receipts. No backfill.

<!-- simple-changelogs-guidance-update version="27" kinds="capability,behavior,onboarding" backfill="not-needed" summary="Current requests override saved communication style for this task. Public notes can emphasize UI labels and check grouping. New website previews default to preview deployments only. Review mobile feed gaps by audience and optionally pair iOS and Android versions." -->
## Guidance 27

Task style wins. Check UI labels and groups, preview sites privately and review mobile gaps and pairing. Preserve settings and history.

<!-- simple-changelogs-guidance-update version="28" kinds="maintenance" backfill="not-needed" summary="Optional Shopify skill added. No changes here." -->
## Guidance 28

No workflow changes.

<!-- simple-changelogs-guidance-update version="29" kinds="capability,onboarding" backfill="not-needed" summary="Compare a simple list with updates grouped by feature in Customize. Your current layout stays unchanged." -->
## Guidance 29

See onboarding and surface design. No backfill.

<!-- simple-changelogs-guidance-update version="30" kinds="capability" backfill="not-needed" summary="Optional localization reuses current translations and flags stale copy. No backfill." -->
## Guidance 30

See [localization](localization.md). No new policy or surfaces.

<!-- simple-changelogs-guidance-update version="31" kinds="behavior" backfill="not-needed" summary="Setup requires explicit consent. Gap reports omit commit subjects." -->
## Guidance 31

Use `gaps[].commit` in place of `gaps[].subject`. History cannot authorize writes.

<!-- simple-changelogs-guidance-update version="32" kinds="capability" backfill="not-needed" summary="Doctor checks local copies and guidance without changing them." -->
## Guidance 32

Static hints cannot prove which copy ran. Keep reports local.

<!-- simple-changelogs-guidance-update version="33" kinds="maintenance" backfill="not-needed" summary="No workflow changes for this distribution." -->
## Guidance 33

No workflow changes for this distribution.
