# Release-Note Surface Design

Read this reference only after explicit user approval or documented repository
policy authorizes the exact archive or compact surface. Authorization,
audience, and platform scope remain owned by
`references/release-note-surfaces.md`.

## Contents

- Component source
- Archive shape
- Compact shape
- Environment boundary
- Inline emphasis
- Group titles and categories
- Layout previews
- Verification
- Seed from canonical history

## Component source

Use the proven repository design system first. With React and no established
primitives, `recommended-web-components` may use the confirmed shadcn/ui on
Base UI recommendation. Preserve existing Radix under
`recommended-web-radix`. Mobile uses `platform-native-components`: Expo UI,
React Native core, an established native kit, SwiftUI, or Jetpack Compose.
`minimal-markup` adds no component-library dependency.

Name every dependency in the confirmed receipt before installation. Follow
current library or platform documentation rather than remembered APIs.

## Archive shape

After explicit user approval names the archive, implement it in the selected
product's existing navigation and theming. Use one readable column, stable
release anchors, body copy of at least 16px/points, a four-point spacing scale,
semantic categories that do not depend on color, shared light/dark tokens, and
explicit empty, loading, offline where relevant, and error states.

Use **Release Notes** for customer history and **Changelog** for protected
technical history unless established naming says otherwise. Keep Web, Mobile,
store, and internal content filtered by their proven selectors.

## Compact shape

After explicit user approval names the compact surface, show the latest
qualifying release with one to three highlights and one archive action. Bound
height, scroll internally, respect safe areas, provide 44px/point touch
targets, keep motion under 200ms, and disable motion when reduced motion is
requested.

Record dismissal by product and release identity, return focus or accessibility
position, and retain a manual path after dismissal. Timing, depth, and
eligibility remain governed by `references/release-note-surfaces.md`.

## Environment boundary

Apply `releaseNoteEnvironmentScope` before rendering any approved Web Release
Notes surface. The route or page, navigation and manual links, compact summary,
and automatic modal share one gate. In `non-production`, local development and
recognized previews remain available while production returns not found or
omits the static route and exposes no entry point. Use an authoritative
environment signal and fail closed when a scoped environment is unknown.

Show the canonical public version for the release being presented. A version
display preference of `exact` keeps the stored value, `friendly` allows an
established treatment such as adding “Version” while preserving that value, and
`hidden` renders no version at all. Never substitute a build number, a
development identifier, or a release name for the public version. An optional
release name may sit beside it, as in `Summer Update · Version 3.2.0`.

## Inline emphasis

Treat supported inline Markdown as presentation data, not visible punctuation.
Render `**named term**` as semantic strong emphasis or the native equivalent,
using the product's established emphasis or accent token when one exists.
Never expose raw emphasis delimiters such as `**` or `****` to users.

Normalize an unambiguous doubled strong wrapper such as
`****named term****` to one strong span. Treat other malformed or unmatched
markers as a content error to correct at the source; do not guess at nesting or
silently discard punctuation.

Use the smallest exact named product term. Product and app surfaces, core
components, filters and categories can qualify. Follow `emphasizeUiTerms`
for UI labels. Focus on capability and practical outcome, not every gesture.
Test safe rendering of plain, repeated, malformed and reserved text; convey
emphasis without relying on color alone.

## Group titles and categories

Under `product-areas`, group single-platform, tabbed and in-app feeds by
screen or product area, never app, platform, implementation, commit or release
labels. Set groups explicitly; infer legacy groups only when unambiguous.

Render exactly one group for each title in a release. Merge matching groups
across the whole release, order them by user importance, and keep a singleton
flat when a category would add no scanning value. Use **Bug Fixes &
Improvements** only as the final miscellaneous fallback; never use **Updates**
as a category.

Patch releases use **Bug Fixes & Improvements** as the release title and render
a flat list with no group layer beneath it. When the preference is `flat`,
render release-level bullets directly while preserving feature-led nested
outcomes that belong to one named feature.

## Layout previews

For approved reader layouts only (never internal or operator history),
use the plain-text comparison in `references/onboarding.md` even if images
are unavailable, declined or fail. For appearance or placement only, an
optional side-by-side can compare one choice at a time, never both at once
or technical settings like versioning. Label it **Preview only. Nothing on your site or app has changed.**

Prefer bundled examples or deterministic local rendering. If neither fits and a tool is
available, offer an illustrative image. Show identical fictional
notes and wording on both sides. Only public or fictional assets; never send sensitive,
unpublished or customer data to an image tool. No paid jobs without approval.
Never require an image. Wait for choice and authorization before changes.

For grouped visuals place one recognizable decorative icon beside each
named major feature, never per bullet. Use the product's existing icon set
when available. Hide icons from assistive technology. Use semantic
headings and one level of supporting bullets. Keep text labels even without
icons. No invented headings for single changes or minor fixes.
Simple lists have no icons.

Verify both layouts preserve wording, release order, dates, versions, links,
deep-link targets, publishing and dismissal behavior. Check screen-reader
labels, focus, keyboard, narrow screens, large text and both themes below.

## Verification

Verify every authorized surface:

1. Keyboard, switch, and screen-reader use can traverse and dismiss it.
2. Focus or accessibility position returns to the prior control.
3. Opening an overlay causes no page layout shift.
4. Long content scrolls inside the overlay, not behind it.
5. Long words, URLs, code, and tables remain contained.
6. Small screens, 200% zoom, and large accessibility text keep actions usable.
7. Light and dark modes meet 4.5:1 body-text and 3:1 large-text/UI contrast.
8. Reduced-motion preferences are honored.
9. Empty, single-entry, offline, and long-history states render correctly.
10. Dates are consistent and never invalid.
11. Signature comments never become visible copy.
12. Overlays respect sticky chrome, safe areas, and required notices.
13. Server-rendered Web stacks have no unstyled flash or hydration mismatch.
14. Named product terms use sparse semantic emphasis without turning whole
    sentences into accent text.

## Seed from canonical history

After explicit user approval names the seed scope, populate each archive from
the complete canonical history eligible for that product. Keep compact
surfaces limited to the latest qualifying release. If historical reconstruction
was deferred or declined, seed only existing canonical content and report the
limit; surface authority never permits reconstructing or rewriting history.
