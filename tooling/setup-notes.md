# Setup implementation notes

Maintainer context for the numbered comments in the canonical setup helper.

## 1

    const COMMUNICATION_SIDECARS = new Set([

Both skills' communication sidecars are settings, never product text,
wherever `--repo` put them: the capped walk skips them at every depth
before counting, so adding one cannot push a real file past the cap or
read as a release-note destination from a monorepo root.

## 2

    const HIDDEN_EVIDENCE_DIRECTORIES = new Set([".storybook"]);

Hidden directories hold version-control, cache, editor, and agent tool
state, such as installed skills, plans, rules, hooks, and launch settings,
whether or not Git tracks them. None of it is the product, and the capped
walk sorts hidden names first, so it skips them all except the hidden
directories setup reads as evidence: Storybook configuration
(DESIGN_SYSTEM_PATH).

## 3

    const integrationFeaturesFor = (

The CMS-only distribution takes the same classify/prepare/verify handoff
for its version-less operator history, so it advertises the protocol and
schema digests but not the public-version features: its handoff is
entry-only and never selects, bumps, or reconciles a version.

## 4

    export const resolveCommunicationPaths = (

Both project files sit at the `--repo` root, beside the policy and the
authoring sidecar and found the same way: no Git is asked. A checkout
whose branch lacks the committed file falls through to the next layer.
The personal file sits beside the personal preferences.

## 5

    const gitIgnoredPaths = async (root: string): Promise<Set<string>> => {

Paths Git ignores (untracked build, cache, and tool output) are not the
product. Git lists them once, with ignored directories collapsed to one
"dir/" entry, so the capped walk never spends its budget inside them.
Outside a Git work tree, or when Git is unavailable, nothing extra is
skipped.

## 6

    interface VersionOwner extends VersionTrain {

Release-train version owners; a "$(...)" build variable reads as null.
A version owner, and whether only release tags count it: a root product
that is not a workspace root, or a published packages/* package, releases
on its own but never joins a shared version line.

## 7

    const sameProduct = (owner: VersionOwner, other: VersionOwner): boolean => {

Whether a package.json is the same product as another owner in its member.
An app's always is; a root or packages/* product only beside an Expo
app.json, a native project with a mobile framework dependency, or a Tauri
app with a Tauri dependency, so an unrelated root site stays its own train.

## 8

    const mirrors = (

package.json beside another owner in its own member, or native files in an
Expo app, mirror. App trains keep letting a root Expo app mirror native
projects in any member, as shared version lines always have; release
trains mirror only within a member.

## 9

    const joins = (

App trains join same-named owners anywhere, as shared version lines always
have. Release trains join only app owners in one member, such as a second
Info.plist; owners in two members, or a product package.json that does not
mirror, release separately.

## 10

    const releaseTrainId = (

Release trains can share a name. The app train that shared version lines
know by it keeps it, or else the first in walk order, where a root product
sorts first; the rest are keyed by their directory, such as `packages/web`,
`apps/admin/ios`, `./ios` for a root native project, or `.` for a root
product.

## 11

    const workspaceAppDependencyEvidence = async (

Each app directory under apps/ names its own framework dependencies, which
a monorepo's root manifest usually lacks and the capped walk may never
reach. Symlinked app directories and ignored names such as build/ are not
read.

## 12

    const dualTargets = async (root: string, base: string) => {

Probes known owner spots in the root, apps/*, and packages/*, past the
capped walk. App trains, where only apps/*/package.json owns a version, are
what shared version lines relate; release trains add a root product that is
not a workspace root and each published packages/* package, and are what
release tags name, at setup and at classify.
Require both native targets in the same product. A dependency alone is not evidence.

## 13

    const trainNamedBy = (prefix: string, names: string[]): string | undefined =

A prefix naming two or more released versions, or the only one, is a
convention; the most matches wins, then the one naming the newest version.
The train a prefix names: the longest train name it contains, so
`web-admin-release-` belongs to `web-admin`, not `web`.

## 14

    const scriptMayTag = (script: string): boolean => {

A package script may create tags when it names a package manager and a
version command anywhere in it, or `git` and `tag`, whatever lies between
or around them. Flags that turn tagging off are not recognized, so such a
script recommends no tags, which the user can change. This only shapes the
recommendation: Simple Changes refuses a tag name that already exists.

## 15

    const GITLAB_TAG_RULE = /\$\{?CI_COMMIT_TAG\b/u;

GitLab jobs run on a tag push through `only: tags` (or `only: refs: tags`)
or a rule whose `if` tests a set CI_COMMIT_TAG; a script that merely prints
the variable, or a rule excluding tags, does not count. This is evidence for
the question only, not a pipeline evaluator: Simple Changes inventories
every tag-triggered effect at release time.

## 16

    const headingTrain = (text: string, names: string[]): string | undefined =>

Versions each release train has released: its own changelog's newest
headings and the root headings that belong to it.
The train a root heading names: the most specific train name it contains
as a word, so `web-admin 2.0.0` never counts toward `web`.

## 17

    const policyWriteErrors = (

Setup never writes a policy whose releaseTags classify would refuse: one
template with two or more public trains under the crossSurfaceVersioning
that same policy records. Every policy write passes through here, so a
stored template is rechecked whenever a later apply rewrites the policy.

## 18

    export const writeAuthoringFile = async (

Stage-and-rename, as the personal preferences file is written. The write
holds the setup transaction marker in the target's directory (the same one
every repository setup write holds), so cooperating applies serialize; it
refuses a target whose stored value changed since inspection read it, or
whose bytes changed while the marker was held, so an intervening edit (a
malformed or formatting-only one included) is never overwritten; and it
does all fallible work on the staged file, so the rename is the last step
and a failure leaves the existing sidecar untouched.

## 19

    const writeCommunicationFile = async (

Stage and install one file. No other setup write touches a communication
sidecar, so this takes no setup transaction marker: it cannot wait on,
recover, or roll back another write, whatever state that write is in.
The caller refuses first while a marker exists, so this never runs
beside an unfinished setup either.
One snapshot of the existing file decides everything: it is refused when
it cannot be used and left alone when it already holds the style. A file
with members this version does not know is refused too, since rewriting
it could lose or alter them. Any other file is replaced after its bytes
are compared with that snapshot's, immediately before the rename; where
none exists the new one is installed without replacing, so of two first
saves one wins and the other is told.
