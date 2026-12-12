# Initial backfill

Read the complete accessible theme history, not just a recent page. Check
for shallow clones, archived branches and available deployment receipts.
Group each change once by release or merge rather than counting parent
and child commits separately. Keep unrelated apps, bots, product edits and
release tooling out of the theme history.

- **Verified historical delivery**: cite an existing successful release
  record linked to the correct shop, role, theme ID, revision and scoped
  readback. Retain its actual evidence level. Never synthesize a v1 receipt,
  browser QA, exact delivery time, actor, version or approval after the fact.
- **Preview**: keep unpublished evidence internal even when Git matches.
- **Git only**: label changes as merged or committed with a Git date and
  revision, not as released. No matching receipt means unknown, not failure.
- **Drift or missing evidence**: record the gap and the next narrow check.
  If prior scope or ID changed, do not use the old proof as a new baseline.

Write plain, short verified shopper outcomes for the merchant. Preserve
technical-only changes, scope, test results, date basis and rollback
references separately. Never expose credentials, identities of shoppers,
configuration data or raw CLI responses. Reruns skip identical evidence
keys (theme, revision, scope digest and proof level); add new evidence
rather than rewriting a previously verified claim.

Report the Git range, counts per class, skipped records and limitations.
Use `partial` when any applicable history or receipt is unavailable and
`failed` when no reliable history can be read. Verify both histories by
reading them back. Do not modify a store or initiate a historical deploy.
