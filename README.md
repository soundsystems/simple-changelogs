# Simple Changelogs

By [Sound Systems](https://sndsys.co)

[![skills.sh](https://skills.sh/b/soundsystems/simple-changelogs)](https://skills.sh/soundsystems/simple-changelogs)

Simple Changelogs is an agent-neutral family of release-history skills. Choose
one changelog-owning distribution for a repository so agents load only the
audiences and release surfaces that exist there.

For a private CMS activity log, see [Recent activity](skills/simple-changelogs-cms/references/recent-activity.md). Choose Off (less usage/tokens), Log only, Log + private activity page (more usage/tokens), or Page + Undo (most usage/tokens). These hints describe setup work. The optional restore and backfill helpers require a host integration. They do not collect edits or change your database on install.

## What it writes

With default settings, each history owner except CMS-only keeps two Markdown
histories, and one change can appear in both at different depths. In this
invented release, the customer entry uses the default product-area grouping,
and each block ends with a comment naming the agent that wrote it and when.

`CHANGELOG.md`:

```md
## 2.4.0 - 2026-09-15

- **Reports**:
  - You can now schedule a saved report to arrive by email as a CSV file
    every day, week, or month.
  - Each scheduled export keeps the filters and columns it was saved with.
<!-- simple-changelogs-signature agent="Example Agent" at="2026-09-15T16:20:00-05:00" -->
```

`DEVELOPER_CHANGELOG.md`:

```md
## 2.4.0 - 2026-09-15

- Scheduled report exports:
  - A `report_schedules` table stores each schedule with a snapshot of the
    report's filters and columns, so later edits to the saved report do not
    change what a schedule sends.
  - An hourly job renders due schedules to CSV and sends them through the
    existing mailer. A failed send retries three times, then pauses the
    schedule.
<!-- simple-changelogs-signature agent="Example Agent" at="2026-09-15T16:20:00-05:00" -->
```

Entries like these come from the skill, and public release-note pages are
derived from `CHANGELOG.md`, never from the developer history.

## Distributions

The Skills CLI reads each directory's `SKILL.md` name and description when it
lists choices. The table below provides the same selection guide.

| Skill | Use it for | Does not own |
| --- | --- | --- |
| `simple-changelogs` | Full cross-surface repositories: customer and developer histories, web, mobile, store, internal, versions, majors, and prereleases | A narrower distro selected by the repository |
| `simple-changelogs-cms` | One structured `CMS_CHANGELOG.json` rendered only for authenticated CMS operators; takes an entry-only release handoff | Public or developer changelogs, versions, tags, and public notes |
| `simple-changelogs-web` | Customer and optional developer histories plus established public web release-note destinations | Mobile/store and CMS operator history |
| `simple-changelogs-mobile` | Customer and optional developer histories plus mobile in-app and existing store-note metadata | Web and CMS operator destinations |
| `simple-changelogs-web-cms` | Public web history and a separate authenticated CMS operator history in one repository | Mobile/store destinations |
| `simple-changelogs-shopify` | Read-only Liquid theme evidence and private merchant and maintainer notes | Root history, headless Web, publishing, store operations and release handoff |
| `simple-changelogs-skill-maintainer` | Skill-development repositories: changelogs, packaged notes, guidance versions, fork provenance, and installable package boundaries | Product-app, CMS, mobile, and store workflows |

`publish-skill`, the maintainer workflow that carries a canonical skill
through its maintained forks and a real Skills CLI consumer installation, now
lives only in [Simple Changes](https://github.com/soundsystems/simple-changes)
(`skills/publish-skill`). Install it from there.

The distributions live in one repository because Skills CLI selects
self-contained skill directories. Separate repositories are unnecessary unless
a distribution later needs independent ownership, versioning, or release
cadence.

### Guidance versions and releases

The integer in each distribution's `SKILL.md` is a behavior checkpoint. From
guidance 25, all seven distributions share one guidance number, so a checkpoint
can leave a distribution's behavior unchanged; its guidance-update notice then
says so. [`distribution-manifest.json`](distribution-manifest.json) lists the
current checkpoint for every distribution and is verified against the
installable `SKILL.md` files. The Git ref or commit identifies the shared
source revision. Report an installation with both identities, substituting the
current checkpoint for `<N>`:

```text
Installed Simple Changelogs from <git-ref-or-commit>.
Selected simple-changelogs-skill-maintainer (guidance <N>) for this repository.
```

Do not shorten that to “Simple Changelogs `<N>`.”

Family releases cover every distribution, and the root `package.json`
`version` names them:

- releases are numbered `0.<guidance>.<patch>`, so guidance 25 ships as
  `0.25.0`;
- every distribution shares that guidance number;
- a fix that leaves guidance unchanged is a patch release, such as `0.25.1`;
- each release is tagged `v<version>`, such as `v0.25.0`, a Git ref you can
  install or report.

## Release-note depth and surface isolation

Public notes adapt to their proven audience. General customer destinations keep
outcome-focused detail, while established expert archives may retain public API,
CLI, SDK, plug-in, device, compatibility, debugging, and comprehensive patch
information that power users or integrators need. Long-form archives can use
named feature narratives, existing approved media, stable product-area
groupings, and an audience-relevant fix ledger without exposing private
developer history.

Long pages may add an anchor-linked feature index so the narrative remains
scannable.

In a monorepo, each destination gets an independent scope map. Web, mobile,
store, CMS, package, and internal notes may share a version while rendering
different eligible outcomes. Shared changes appear in more than one destination
only when evidence proves that each audience is affected; positive and negative
selector checks prevent unrelated platform or role details from leaking across
surfaces.

One repository and one canonical customer history can also contain several
independent release trains. A monorepo proves shared source ownership, not a
shared release version, so different products may sit on different public
versions without that being drift:

```text
Mobile public version: 3.2.0     iOS build number:     1842
Web public version:    6.7.0     Android version code: 1842
Development version:   3.2.0-rc.4+abc123
```

Build numbers and development identifiers are linked release evidence, never
alternate public versions and never a reason to bump one. Optional
`crossSurfaceVersioning` records whether surfaces are `shared`, `independent`,
or `mixed`; when several public version owners exist and the relationship stays
ambiguous, the skill asks once, records the answer, and leaves version fields
untouched until then.

In the full distribution, optional `sharedVersionLines` lets separately
versioned apps, such as Web, iOS, Android, or desktop, share one public number.
A `catch-up` line lets an app that is behind ship the highest released number,
so Web `1.0.0` makes Mobile's next release `1.0.0`; a `bump-shared` line gives
every release the next number and lets apps that did not ship skip it. Setup
detects the apps and asks one plain question; release notes still describe
each app's own changes at their actual impact.

For the full distribution, setup asks where people should read mobile-specific
history whenever inspection reports mobile applicability as detected or
uncertain; a complete scan that finds another product shape and reports mobile
as not detected suppresses the question and leaves the value unresolved. The
owner chooses **App stores only**, **Mobile app and app stores —
no Web**, **Web and mobile — one tabbed Release Notes page**, or **Web and
mobile — separate Release Notes pages**. Store-only prepares concise storefront
copy without adding an in-app history; the other choices retain established
in-app and store destinations. The feeds still come from one canonical item set
with explicit surface selectors, and shared outcomes remain visible to every
product they affect.
The repository policy stores that choice as `mobileReleaseNotePlacement` with
value `store-only`, `mobile-only`, `web-tabs`, or `web-page`.

Surface onboarding scans before it proposes. It reports existing release-note
destinations separately from Web, Mobile, store-metadata, CMS, and workspace
structure evidence; reuses established eligible destinations; and recommends a
specific new destination only when none exists. If the requested product shape
is not present, setup asks whether it is a planned surface or whether the owner
wants to choose again. A planned choice never invents an app root, CMS route,
authentication boundary, store credential, or monorepo layout.

### Curated release notes

Repositories that record `publicReleaseNotes: "curated"` add a derived public
layer: `RELEASE_NOTES.md` at the repository root, generated from the customer
changelog at each release boundary. It selects highlights, rewrites headlines,
and rolls the remainder into one line; it is never authored directly and never
introduces facts the changelog does not contain. Each curated section carries a
provenance comment accounting every changelog entry as highlighted, rolled up,
or omitted, and `query.ts check` verifies that coverage mechanically —
Breaking and Security entries can never be filtered out. Each Markdown
changelog distribution's `references/curation.md` documents the conventions;
the CMS-only distribution has no curated layer, and its operator-surface rules
live in `references/cms-surface.md`.

## Install and update

Development happens on [GitLab](https://gitlab.com/soundsystems/simple-changelogs).
The read-only [GitHub mirror](https://github.com/soundsystems/simple-changelogs)
contains the same release trees and is the recommended Skills CLI source.
Prefer a reviewed release tag or full commit over a moving branch. The Skills
CLI records GitHub source identity in its lock file for future updates.

### Recommended layout

One shared install. One history owner per project.

Use a version-pinned installation per host or filesystem shared by the agents
that use it. On a typical workstation, the Skills CLI shared root
is `~/.agents/skills/`. Some agents discover that root directly (recent
Skills CLI versions treat Codex as a universal target); others need their
own skill directory linked to the shared distribution. This is a local layout, not a repository requirement.

| Layer | What belongs there |
| --- | --- |
| Shared installation | The selected, self-contained skill directories from an exact release; directly discovered or shared through supported symbolic links (or Windows directory junctions) |
| Repository | One selected changelog owner, its confirmed policy, canonical histories, source/destination rules, branding, and any authorized localization configuration |
| Exception | A repository-local pinned distribution, or a deliberately maintained fork, when CI needs an exact self-contained tool or the project genuinely changes the workflow |

A host can have several distributions available globally for different
projects. Do not load all of them for one project: choose the one owner in the
distribution table above. A Liquid theme may additionally use the scoped
Shopify companion; it never owns the root history or release handoff.

For example, a studio with a product site and a publishing dashboard:

```text
shared skills (v0.33.0)
  simple-changelogs-web      <- Codex direct + Claude link
  simple-changelogs-web-cms  <- Codex direct + Claude link

studio-site/        selects web
studio-dashboard/   selects web-cms
```

The site owns its public history; the dashboard keeps public notes and
authenticated operator notes separate. Both share the same release pin.

A link in an agent directory is not another copy of the skill. Updating its
real target updates every consumer that still links to it. A copied or
repository-vendored distribution is independent and will not follow a global
update. Check direct discovery and actual links rather than assuming them
from the install summary.
Separate Windows, WSL and other Linux filesystems require separate installs
unless the actual, supported link targets resolve to a common installation.
Do not link a WSL runtime to a Windows skill merely because both can see the
same drive; verify path resolution and Bun/Git execution in the consuming
environment.

### Install a reviewed release

List the distributions without installing; replace the example tag with the
release you have reviewed. If checking release provenance, verify the tag's
peeled commit (or the full commit used as the pin) against the canonical
GitLab release and compare the installed tree.

```sh
git ls-remote --tags https://github.com/soundsystems/simple-changelogs.git 'refs/tags/v0.33.0*'
bunx skills add 'https://github.com/soundsystems/simple-changelogs.git#v0.33.0' --list
```

Install the distribution you need globally and target only the agent
integrations you actually use. For example, to make the full distribution
available to Codex and Claude Code:

```sh
bunx skills --version
bunx skills add 'https://github.com/soundsystems/simple-changelogs.git#v0.33.0' \
  --skill simple-changelogs --agent codex --agent claude-code -g -y
```

Use the distribution names above for web, CMS, mobile, web+CMS or skill
maintenance. Use `pnpx` instead of `bunx` if preferred. Avoid `--all`, wildcard
agent targets and `--copy` when your intent is a shared install. CLI versions
and platforms can differ or fall back to copying; inspect the real paths.
Use a reviewed Skills CLI version in automation. A deliberate copy is
appropriate when a target cannot use links, but it must be updated separately.

### Update and verify

1. Identify the shared directory and all existing consumer links or copies.
   Read their current source pins and selected distributions. Preserve any
   local modifications; do not overwrite a divergent fork or active worktree.
2. Review and verify the exact next release. Retain the previous skill
   directories, installer lock entries and link targets for rollback. Use the
   same explicit pinned `skills add` command (with the new approved tag) for
   the existing distribution names and actual agents only. Do not assume an
   unqualified `skills update` advances a release pin.
3. Verify the shared files against the approved release's distribution tree
   (or a verified release archive), the lock ref and folder hash where
   available, and the real consumer paths. On POSIX, for example:

   ```sh
   ls -ld ~/.agents/skills/simple-changelogs ~/.claude/skills/simple-changelogs
   (cd ~/.claude/skills/simple-changelogs && pwd -P)
   grep 'Current guidance version:' ~/.agents/skills/simple-changelogs/SKILL.md
   bun ~/.agents/skills/simple-changelogs/scripts/setup.ts inspect \
     --repo . --task-mode read --json
   ```

   For direct-discovery agents, the shared root itself is the installed
   skill; no second link is required. Inspect an agent-specific link only
   when that integration actually uses one. On Windows PowerShell, inspect
   `Get-Item -Force` on the corresponding agent directory and its `LinkType` and `Target`, and run the selected
   distribution's setup helper against a real project using native Bun.
   Use `git ls-tree -r <verified-commit>:skills/<distribution>` in a verified
   source checkout to compare Git blob identifiers (and modes), or compare
   files with a verified archive. The read-only helper checks policy and
   distribution selection; it is not an installation checksum.

4. If a CLI copied instead of linking, keep the verified copy until it can
   safely be reconciled to the shared source. Do not delete an unknown
   directory. On failure restore the previous files, lock evidence and link
   topology, then reverify. New agent sessions may need to reload discovery.

Installing new files does not acknowledge repository guidance, change
settings, enable localization, backfill history, or authorize publication.
Keep those decisions separate from runtime upgrades. The setup checkpoint
below explains the first subsequent write.

### Check which copy a project selects

From the directory of a trusted Simple Changelogs owner, run Doctor against
the project root. Use **local storage only** for the project, home directory,
skills and linked targets. Avoid network mounts and mapped drives. Doctor
cannot verify the underlying storage. Keep the JSON report on your machine
because it includes local paths.

```sh
bun scripts/doctor.ts --repo /path/to/project
```

Look at `selection`, `localOverrides` and `problems` before changing any files.
Doctor reads known locations and can miss custom copies. A matching marker
and skill description cannot verify a complete release. A mention in agent
instructions cannot prove which copy ran. Confirm the actual route in your
agent and verify the release files separately. Doctor leaves your project,
installed skills and settings unchanged. The Shopify companion has no Doctor.

## Distribution selection in a repository

The Markdown-based distributions use `.simple-changelogs.json`. New policies
record one of:

```json
{
  "schemaVersion": 1,
  "distribution": "web",
  "guidance": {
    "version": 25,
    "backfillStatus": "completed"
  },
  "developerChangelog": "required",
  "releaseNoteGrouping": "product-areas",
  "majorReleaseNaming": "named",
  "signatures": "agent-and-timestamp",
  "newReleaseNoteSurfaces": "ask",
  "crossSurfaceVersioning": "independent",
  "releaseNoteEnvironmentScope": "non-production",
  "releaseNoteLinks": "when-useful",
  "releaseTags": "v{version}"
}
```

Allowed `distribution` values are `full`, `web`, `mobile`, `web-cms`, and
`skill-repository`. Each value selects one skill directory:

| `distribution` value | Skill directory |
| --- | --- |
| `full` | `skills/simple-changelogs` |
| `web` | `skills/simple-changelogs-web` |
| `mobile` | `skills/simple-changelogs-mobile` |
| `web-cms` | `skills/simple-changelogs-web-cms` |
| `skill-repository` | `skills/simple-changelogs-skill-maintainer` |

Existing policies without the field remain backward
compatible with the full distribution unless the repository explicitly selects
another one.

CMS-only uses `.simple-changelogs-cms.json` and a validated
`CMS_CHANGELOG.json`. The combined web+CMS distribution uses both the standard
policy and the CMS policy because their sources and audiences remain separate.

`simple-changelogs-cms` ships a `changelog-provider.json` (distribution
`cms`) that advertises request v1, receipt v2, and the same schema digests as
the other distributions, without the legacy receipt-v1 or public-version
features. Its
handoff is entry-only: Simple Changes delegates on the `none` boundary and the
`cms-operators` train, `prepare` writes the operator entry into
`CMS_CHANGELOG.json`, and `verify` proves the entry is in the finalized
target. No phase selects a version, creates a tag, or produces a public note;
see `skills/simple-changelogs-cms/references/release-handoff.md`.

Every distribution ships `scripts/handoff.ts` for these handoffs. It computes
the canonical-JSON SHA-256 policy, decision, changed-path, and prior-receipt
digests and assembles a receipt from the request and the agent's findings, so
no one builds a receipt by hand. It writes nothing; Simple Changes validates
the result:

```sh
bun skills/simple-changelogs-web/scripts/handoff.ts digest json prepared.json
bun skills/simple-changelogs-web/scripts/handoff.ts receipt --request request.json --findings findings.json
```

For an approved public Web archive, `releaseNoteEnvironmentScope` can expose
the complete surface in `all-environments`, `non-production`,
`production-only`, or `disabled`. The gate includes the route or page,
navigation and manual links, compact summaries, and automatic modals. Local and
preview only (`non-production`) is recommended for marketing and client sites:
production does not serve the route or expose an entry point, while development
and recognized previews keep it available. Generation, archive-data sync,
deployment, and publication remain separate decisions.

Every versioned distribution may record `releaseTags`: `"v{version}"`, another
`<prefix>{version}` template, one template per release train such as
`{ "web": "web@{version}" }`, or `"none"`. Simple Changelogs names each
release's tag in its release receipt; Simple Changes 0.27.0 or later creates
and pushes it when the release goes out. Setup recommends the repository's
existing tag style, one tag per app for several apps, or no tags when release
tooling already creates them. CMS-only history has no release to tag.

Product distributions may also record `releaseNoteLinks` as `when-useful`
(recommended), `ask`, or `disabled`. This controls contextual actions from an
individual release item to a verified app route or screen; it does not disable
summary-to-archive navigation. The setting is repository-only, and every target
must ship in the same release and match audience, permission, feature-flag,
platform, and environment eligibility.

Public-history distributions record `releaseNoteGrouping` as `product-areas`
(the default) or `flat`, and `majorReleaseNaming` as `named` (the default) or
`version-only`. Product-area grouping merges repeated user-recognizable areas
and avoids one-bullet categories. Stable majors may receive a reviewed
descriptive title beside the canonical version. Minor releases require no
title; patches use **Bug Fixes & Improvements** with a flat bullet list and no
second category layer. Both choices are portable onboarding preferences and
grant no version, publication, deployment, or store authority.

For an authorized reader-facing page, in-app feed or overlay, **Customize**
and **Change something** let you compare **Simple list** with **Grouped by
feature** [using the same four updates](skills/simple-changelogs/references/onboarding.md#release-note-organization-and-major-names).
Ask for the comparison later, too. Images are optional. Recommended setup
keeps your existing layout without an extra question.

A sole repo-local distribution is selection evidence. A global installation is
only availability; it does not override a repo-local distro or explicit
repository instructions. When selection conflicts, agents stop before writing
instead of running two workflows.

A saved guidance checkpoint is a repository decision, not the installed
release number. A new release may report intervening guidance and questions
during read-only inspection; answer applicable questions before a subsequent
write, choose whether to keep existing settings or review the changes, and
never advance the saved guidance merely because skill files were upgraded.
Historical backfill is separately authorized.

Localization is opt-in for verified destination locales. Guidance 30 makes
localization available without changing canonical history. Add
`.simple-changelogs-locales.json` and its per-source/locale files only for an
approved project and scope, follow the selected distribution's localization
reference, use read-only `localize.ts plan` to find missing or stale entries,
and verify `localize.ts check` before rendering authorized destinations.
Keep older history out of coverage unless backfill was approved, preserve
human translations, and never turn internal operator or developer notes into
public release notes. Installing a release does not make or send translations.

## First-write onboarding

### New repo? First run.

No config file to copy, no setup ceremony before you start coding. Open the
repository in a supported agent, select its changelog owner, and ask for a
release note or a changelog setup. A global install makes the skill
discoverable to the configured agent; it is not a background hook that runs
on `git init` or every new repository. Once invoked, the skill inspects the
repository before its first write and detects missing policy, existing
history, actual destinations and applicable saved defaults.

```text
new repo + first changelog task
  -> inspect (no writes)
  -> choose a setup
  -> confirm the policy receipt
  -> continue the original task
```

Make the routing explicit in the project's agent instructions when your
harness supports them. For example, a small website's `AGENTS.md` might say:

```md
Use simple-changelogs-web for customer/developer changelogs,
release-note drafts and public release history. Inspect before first
write; keep read-only questions read-only. Use Simple Changes for
review, integration and publication gates.
```

The selected owner handles its supported surfaces, not every coding task.
A CMS-only project routes operator-facing history to the CMS owner instead;
web+CMS uses the combined owner. An agent can discover the global skill and
route these tasks, but a prompt is not a deterministic automation hook.
Pin and run the documented read-only checks in CI if you need guaranteed
verification independently of agent invocation.

For a project using the globally installed full distribution, check the first
run yourself:

```sh
bun ~/.agents/skills/simple-changelogs/scripts/setup.ts inspect --repo . --task-mode write --json
```

An unconfigured repo reports `policy.state: absent`,
`status: needs-input`, `onboardingRequired: true` and `writes: []`.
The agent offers recommended setup, customization, or run-only preferences.
Only confirmed choices become durable policy; reusing a developer profile
does not carry over another project's product, routes or authorization.
For an existing history, the applicable initial backfill belongs in the
confirmed setup receipt; for a brand-new history, there is nothing to
backfill.

Every history-owning distribution includes this deterministic, non-TTY helper.
Read-only
questions and previews use `--task-mode read`: no required onboarding and
no policy writes.

When policy is missing, the agent summarizes detected distribution, histories,
released headings, established destinations, and applicable global defaults.
It then offers recommended setup, customization, or run-only preferences as a
numbered, choose-one question. Every unresolved option explains the outcome,
user impact, saved change, and tradeoff; diagrams are included where audience,
environment, data flow, or write scope is easier to compare visually. Questions
are presented one at a time so production users receive the setup in digestible
pieces. The user confirms a plain-language receipt before durable writes, and
the agent continues the original changelog task after setup.

When released history exists, recommended onboarding includes an initial
backfill of the complete accessible history from the oldest trustworthy
evidence through setup. Large histories may be processed in reviewable batches,
but a recent window or representative sample cannot be recorded as completed.
The final onboarding question asks only whether to defer or decline that
default; confirming the receipt starts it without a separate approval.

```sh
bun skills/simple-changelogs-web/scripts/setup.ts apply \
  --developer-history required \
  --release-note-grouping product-areas \
  --major-release-naming named \
  --signatures agent-and-timestamp \
  --new-surfaces ask \
  --backfill not-applicable \
  --scope repository \
  --setup-style recommended \
  --confirm \
  --repo .
```

`--scope all-projects` saves a private solo-developer profile containing only
developer-history, release-note grouping, major-release naming, signature,
missing-surface, version-selection, and setup-style defaults.
Repository distribution, audiences, destinations, routes, authentication,
released-history state, metadata, and publication authority are always
rediscovered. Storage uses:

- macOS: `~/Library/Application Support/simple-changelogs/preferences.json`
- Linux: `${XDG_CONFIG_HOME:-~/.config}/simple-changelogs/preferences.json`
- Windows: `%APPDATA%/simple-changelogs/preferences.json`

Set `SIMPLE_CHANGELOGS_CONFIG_DIR` to override the containing directory in
tests or automation. CMS-only and web+CMS application additionally require
`--cms-auth-proven`, `--cms-surface-proven`, and an exact `--cms-route`; the
helper never derives CMS access authority from global preferences.

### Ultra-Simple Mode

For people who want the result and not the tooling: short messages, no tool
terms unless you use them first, and a question only when your answer changes
what happens. Every distribution carries the same rules in
`references/communication.md`, which also governs how the skill talks in its
standard voice.

Ask your agent to turn it on, or run the `scripts/setup.ts` bundled with the
skill your project uses. For a project that uses the full distribution:

```sh
bun skills/simple-changelogs/scripts/setup.ts apply \
  --communication ultra-simple --scope repository --confirm \
  --repo /path/to/your/project
```

If inspection reports a distribution conflict, the helper refuses and writes
nothing. The only file this command can write is
`.simple-changelogs-communication.json`, beside the policy at the `--repo`
root, and the helper refuses any option that asks for another settings or
history change and never recovers an interrupted setup, so the mode can never
change policy or history. Commit the file and it is the project's default;
each person's own setting still outranks it. A checkout whose branch does not
have the file yet falls through to the next setting. `--scope all-projects`
saves a private setting for you in every project, and `--communication
standard` turns it off. A project that turned the mode on in Simple Changes
(`.simple-changes-communication.json`) gets it here with no file of its own.

### Query the history

The Markdown changelog distributions bundle a read-only `scripts/query.ts`
helper so agents and humans can treat the raw files as a queryable source of
truth. It never writes, caches, or indexes anything:

```sh
bun skills/simple-changelogs-web/scripts/query.ts releases --repo .
bun skills/simple-changelogs-web/scripts/query.ts show unreleased --log customer --repo .
bun skills/simple-changelogs-web/scripts/query.ts entries --since 2026-07-01 --grep "release" --repo . --json
bun skills/simple-changelogs-web/scripts/query.ts show 2.1.0 --log customer --omitted --repo .
bun skills/simple-changelogs-web/scripts/query.ts gaps --since v2.1.0 --repo .
```

`gaps` lists the merges since a release tag (by default the newest one the
`releaseTags` template names) that add no changelog lines, using plain Git.

`check` lints structure (unrecognized release headings, malformed signature
comments, parser diagnostics) and exits nonzero on problems so it can join
verification checklists. It also holds Fastlane and Gradle Play Publisher
store notes to the App Store's 4,000 and Google Play's 500 characters per
locale, counted in Unicode code points. Both the canonical
`<!-- simple-changelogs-signature ... -->` comment and the older
`<!-- Agent: ... -->` dialect are recognized when attributing entries. In
curated repositories, `entries --ids` prints the entry identities that
curation provenance comments reference, and `check` also verifies curation
coverage whenever `RELEASE_NOTES.md` exists. Each distribution's
`references/querying.md` documents the subcommands and filters.

## Shopify theme companion

For a Liquid theme, install the scoped companion **without** changing the
root changelog distribution. It can coexist with the skill-maintainer
distribution in a mixed repository. A headless site keeps its Web owner.
The companion does not delegate or accept a Simple Changes release handoff.

```sh
bunx skills add https://github.com/soundsystems/simple-changelogs.git#v0.33.0 --skill simple-changelogs-shopify
```

See [first use](skills/simple-changelogs-shopify/references/onboarding.md)
for the role and digest pins. Pilot with an explicitly authorized unpublished
theme. For the first baseline, two separately authorized reads establish
a point-in-time observation only. A trusted baseline and two new live reads are necessary
for a new scoped live receipt; no input grants store-write permission.

## Manual install

When the Skills CLI cannot provide a shared link, copy only the selected
self-contained directory from a verified release checkout or archive. For a
fresh shared install (never overwrite a different existing path):

```sh
mkdir -p ~/.agents/skills ~/.claude/skills
cp -R skills/simple-changelogs-web ~/.agents/skills/
ln -s ~/.agents/skills/simple-changelogs-web ~/.claude/skills/simple-changelogs-web
```

Run these examples from the verified source. Confirm both skill destinations
are absent before running them; where they exist, use the update/rollback
procedure above instead. Agents that directly discover the shared root need
no added link. Adapt other agent paths to their documented skill directories.
On Windows, a supported directory junction or symbolic link can serve the
same purpose (for example, PowerShell's `New-Item -ItemType
Junction` with an absent agent destination and the verified shared
distribution as its target). Verify the result. If links are unavailable,
install a separate exact copy and record its pin for future updates.

For repository-local reproducibility, prefer installing the exact reviewed
tag/commit into the project's skill directory from a pinned CI bootstrap.
If the repository must vendor the tool, copy only the selected
self-contained distribution into `.agents/skills/`, record its provenance,
and review the upgrade like any dependency. Use relative links within the
checkout only where supported; never commit a symlink to a user's home
directory. Repos that just need different release-note policies or branding
keep that configuration in the repository and use the shared runtime.

Each installed directory contains runtime instructions, references and
deterministic helpers when applicable. It does not contain repository model
adapters, fixtures, contributor tests or the eval protocol. Manual copies
lack an installer-generated lock entry: record and verify their exact source
ref/commit and hashes independently rather than inventing lock evidence.

## Development

Requires Bun, Git, and a POSIX shell:

```sh
bun install
bun run typecheck
bun run lint
bun run test
bun run eval
```

`bun run eval` validates all selectable package boundaries, runs the full
distribution's deterministic contract suite, and validates the CMS fixture.
Every installed skill must contain exactly one root `SKILL.md`; the entire
`tooling/` tree must contain none.

Some installed files are byte-for-byte copies of one canonical source: the
setup, handoff, query, and CMS helpers, the minified protocol schemas, the
shared communication, release-handoff, version-decisions, and testing-notes
references, the fork checker, and the authoring preferences data (`agents/harnesses.json`,
canonical in `tooling/simple-changelogs/agents/`, and the authoring and harness
schemas, canonical in the full distribution). Edit the canonical source, then
run `bun run sync-distros` to rewrite
every copy. `bun run sync-distros --check` reports drift without writing, and
`bun run eval` fails on any drift.

The optional authenticated behavior harness remains repository-only:

```sh
bun tooling/simple-changelogs/scripts/eval.ts behavior \
  --adapter tooling/simple-changelogs/scripts/adapters/codex.ts

bun tooling/simple-changelogs/scripts/eval.ts behavior \
  --adapter tooling/simple-changelogs/scripts/adapters/claude.ts

bun tooling/simple-changelogs/scripts/eval.ts behavior \
  --adapter tooling/simple-changelogs/scripts/adapters/hermes.ts

bun tooling/simple-changelogs/scripts/eval.ts behavior \
  --adapter tooling/simple-changelogs/scripts/adapters/cursor.ts

bun tooling/simple-changelogs/scripts/eval.ts behavior \
  --adapter tooling/simple-changelogs/scripts/adapters/grok.ts
```

Adapters use existing local CLI authentication and never store keys:

```sh
codex login status
claude auth status
hermes status
cursor-agent status
grok version
```

Optional per-run model variables are
`SIMPLE_CHANGELOGS_CODEX_MODEL`,
`SIMPLE_CHANGELOGS_CLAUDE_MODEL`,
`SIMPLE_CHANGELOGS_HERMES_MODEL`,
`SIMPLE_CHANGELOGS_CURSOR_MODEL`, and
`SIMPLE_CHANGELOGS_GROK_MODEL`. Hermes also accepts
`SIMPLE_CHANGELOGS_HERMES_PROVIDER`.

The harness uses a provider-neutral JSON stdin/stdout contract. Bundled adapters
isolate temporary fixtures and keep the selected skill directory read-only.
See [tooling/simple-changelogs/EVAL.md](tooling/simple-changelogs/EVAL.md) for
commands, response schemas, isolation details, authentication, case filters,
and extension guidance.

## Forks

A repository-local fork can specialize audiences, commands, and release
surfaces while retaining a provenance pin:

```md
Forked from `simple-changelogs` @ `<short-sha>`. <project>-specific deltas:
<audiences, policy sources, release surfaces, commands, ...>
```

Run the checker from the selected installed distribution or canonical source:

```sh
skills/simple-changelogs/scripts/check-fork-sync.sh \
  path/to/fork/SKILL.md \
  /path/to/simple-changelogs \
  origin/main
```

Exit `0` means current, `1` behind, `2` invalid input, and `3` divergent.
Put `--pin-parity` before the fork path, and drop the ref, to compare the fork
with the pinned upstream files themselves: it also catches upstream content
older than the pin that the fork never received, apart from the intentional
deltas the fork lists in its `references/fork-maintenance.md`.
A fork is a separate maintained tool, not another agent-directory link. Global
upgrades do not update the fork. Check its pinned parity before advancing to
a reviewed upstream release, distinguish intentional project changes from
missing upstream content, and port only after preserving project-specific
policy, audience and delivery behavior. Test that fork's actual entry points
and release handoff after the port; retain the previous pin and review the
change before integration. Do not switch a running release workflow to
another runtime or mutate its policy merely to match the global version.

Repo-local precedence is a documented convention, not a claim that every
runtime loader deduplicates automatically.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

## Repository layout

- `skills/simple-changelogs/` — full cross-surface runtime distribution.
- `skills/simple-changelogs-cms/` — CMS-only runtime distribution and
  validator.
- `skills/simple-changelogs-web/` — web-only runtime distribution.
- `skills/simple-changelogs-mobile/` — mobile/store runtime distribution.
- `skills/simple-changelogs-web-cms/` — combined public-web and protected-CMS
  runtime distribution.
- `skills/simple-changelogs-skill-maintainer/` — lean distribution for repositories that develop or distribute skills.
- `tooling/simple-changelogs/` — full contract and behavior harness, fixtures,
  schemas, tests, and Codex, Claude Code, Hermes, Cursor, and Grok adapters.
- `tooling/simple-changelogs-cms/` — CMS fixtures and contributor tests.
- `tooling/distributions.check.ts` — installed package-shape and discovery
  boundary validator.
- `tooling/sync-distros.ts` — writes every byte-synced installed copy from its
  canonical source; `--check` reports drift instead.
