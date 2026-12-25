# bump-release

Cut a release: flip the current Upcoming changelog entry to Released, version
**only the package(s) the release actually changed**, and land the result on
`acc`. Handles both changelog entry shapes — the current per-commit format
(`format: 'commits'`, used by every new entry) and the legacy sections-based
format still carried by historical entries.

This is the same skill used in `ronl-business-api`, adapted for this repo's
shape: an npm workspaces monorepo with `packages/frontend` and
`packages/backend` (no `packages/shared`), plus `packages/ropa-site` — a
static site with **no `package.json`**, deployed by its own path-filtered
workflow but never version-bumped. The changelog lives in
`packages/frontend/src/changelog.json` (plain JSON, not a typed
`changelog-data.ts`) — `Changelog.tsx` renders both the legacy `sections`
shape and the new `commits` shape via a type-cast union at the import
boundary (JSON module imports don't support forward-declared shapes the
data doesn't have yet).

> Why scope matters: `azure-frontend-*.yml` and `azure-backend-*.yml` are
> path-filtered on `packages/frontend/**` / `packages/backend/**`. Bumping
> `packages/backend/package.json` on a frontend-only release doesn't itself
> trigger a deploy (deploys are path-filtered, not version-filtered) but it
> does make the backend's version lie about what it's actually running. So
> bump-release versions per scope, and the package versions are allowed to
> drift apart — root always tracks the overall released version.

> **No endpoint-map reconciliation step.** Unlike `ronl-business-api`, this
> backend's route list (`packages/backend/src/routes/registry.ts`) is
> already the single source of truth for both mounting and the root page —
> there's nothing to manually keep in sync.

## Versioning: CalVer `YYYY.MM.patch`

Released versions use CalVer, not SemVer — matching the Norm Editor's
convention (`scripts/generate-changelog.mjs`'s release-tagging scheme) and
the same adoption already done for the CPSV Editor:

- `2026.07.0` — first release cut in July 2026
- `2026.07.1` — a same-month follow-up release
- `2026.08.0` — the first release of the next month (patch resets to `0`)

To pick the next version: take the current date's `YYYY.MM`. If the most
recent **Released** entry in `changelog.json` already has that same
`YYYY.MM` prefix, increment its patch number by 1. Otherwise (first release
of a new month, or no prior release at all this month) use patch `0`. This
is a single, product-wide version sequence — it does not vary by `scope`;
a backend-only release and a frontend-only release still share the same
next-CalVer-in-sequence number.

Note this is a CalVer _string_ only — no git tags are created, and nothing
else about the release workflow changes (no `generate-changelog.mjs`, no
commit-message enforcement, no `versions.json`). Historical entries already
in `changelog.json` (SemVer strings like `1.9.13`, `1.9.12`) are left as-is;
only new entries going forward use CalVer.

## Repo-specific process constraints (apply throughout, not just here)

- **Branch off `acc` first.** Never implement directly on `acc` — create a
  feature branch (e.g. `feat/<short-name>`) before touching anything.
- **Do not commit until the user has accepted the change.** Implement,
  type-check, lint, format — then stop and hand off. Staging (`git add`) is
  fine; `git commit` is not, until the user has run their own acceptance
  test and explicitly approves (or explicitly asks you to commit).
- **Never use `@'...'@` for commit messages via the Bash tool.** That's
  PowerShell here-string syntax; in bash it concatenates a literal `@` onto
  the message. Use plain `-m` quoting for a short message, or write the
  message to a temp file and commit with `git commit -F <file>`. **Never use a
  shell heredoc**, not for a commit message and not for anything else: quotes,
  apostrophes and em dashes break its parsing. After committing, sanity-check
  `git log --oneline -1` — the subject must never be a bare `@`.
- **Run `npm run format` before staging.** Avoids lint-staged reformatting
  mid-commit.

## Entry shape

```jsonc
{
  "format": "commits",
  "version": "2026.07.0", // CalVer YYYY.MM.patch — see "Versioning" above
  "status": "Upcoming", // bump-release flips this to "Released"
  "date": "23 jul 2026",
  "scope": "frontend", // "frontend" | "backend" | "both"
  "commits": [
    {
      "sha": "abc1234",
      "author": "Steven Gort",
      "type": "feat", // feat | fix | test | docs | chore | refactor | ci | other
      "subject": "Clean, readable release-note header",
      "details": [
        "One or more body paragraphs, same technical depth as the commit message.",
      ],
    },
  ],
}
```

## Steps

### 0. Reconcile outstanding pull requests

Run this **before touching any version**. A pull request merged outside a
release entry ships silently and appears in no changelog, so the release
history stops being a record of what is actually deployed. This repository now
has Renovate raising dependency pull requests continuously, so the queue is
rarely empty.

```bash
gh pr list --state open --json number,title,author,files
```

Present the open pull requests and ask which are in scope: all, a subset, or
none. Out-of-scope ones stay open and are gathered by the next release.

**A pull request showing `CLEAN` with zero checks has not been audited -- it has
not run the gate, not passed it.** Read the check list, not just
`mergeStateStatus`. This used to happen to every stacked pull request, because
the audit was branch-filtered to `acc`/`main` and a retarget fires no
`pull_request` event; closing and reopening was the only cure. Fixed in the
workflow on 2026-09-02, so it should not recur -- but the reading habit is worth
keeping, and `ronl-business-api` and `ttl-editor` still carry the old shape.

Then:

1. **Merge the in-scope ones before any version editing.** Dependency pull
   requests rewrite `package-lock.json` -- the same file step 4 edits. Bump the
   version first and the merge either conflicts or silently reverts it.
2. **Read each dependency pull request's checks before merging it, and verify
   locally only what they do not cover.** A dependency pull request touches
   `package.json` and `package-lock.json`, so both deploy workflows run on it:
   the backend's lint, OpenAPI lint, typecheck, tests and build (its `changes`
   job matches the lockfile and manifest), and the frontend's lint, typecheck
   and tests. `audit` runs `check-format` with the repository's own prettier, so
   a formatting-tool upgrade that reformats existing files fails there instead
   of on the _next_ person's push, as prettier 3.9.6 did on 2026-08-29. What no
   check sees is the running app: a dependency that changes behaviour no test
   pins. For a runtime dependency, start the app on the branch and try the
   affected feature. A check reported as **skipped** means its workflow judged
   the pull request irrelevant; confirm that is true before relying on it.
   (This step used to say the backend workflow was `push`-only and
   `check-format` ran in no workflow. Both had stopped being true; #254 item 12.)
3. **Re-check mergeability between merges** when several touch the same file.
   The `acc` ruleset does not require branches to be up to date, so merging one
   leaves the next based on a stale tree. Renovate rebases on conflict but not
   otherwise -- a stale branch that merges cleanly can still produce a lockfile
   npm will not accept. Trial-merge locally and run `npm ci` before trusting it.
4. **Say that each merge to `acc` triggers an acceptance deploy** when proposing
   to merge several.
5. **Bring the working branch up to date with `acc` afterwards** -- rebase if the
   branch is unpushed, merge if it is not. Only then compute the range in step 1.

### 1. Determine the released version and scope

- Read `packages/frontend/src/changelog.json`.
- The first entry in `versions` is the one being released — extract its
  `version` string. If an explicit version was passed as an argument, use
  that instead and find it in the array. If no version was passed and a new
  entry needs authoring, compute the next CalVer string per "Versioning"
  above.
- **If the first entry's `status` is already `Released` (or `Latest` — the
  pre-existing status label that historically marked "most recent", not a
  workflow state), there is no pending entry** — stop and author a new one
  first (see below) before continuing. Do not fabricate changelog content
  without confirming it with the user.

#### Authoring a new entry (when there is no pending one)

1. Find the commit range: `PREV=$(git log --grep='^chore: bump release' -n 1 --format=%H)`
   (may be empty the first time this runs — if so, use the branch's
   divergence from `acc`/`origin/acc` instead), then `git log $PREV..HEAD --no-merges --oneline`. Drop any commits already
   covered by an existing entry.

   **`--no-merges` is required.** Releases land through pull requests now, so
   every range contains merge commits, and a merge commit carries no content
   for a changelog.

   **Compute the range only after step 0 has brought the branch up to date.**
   Merging `acc` in can surface conflicts that need their own fix commits, and
   rebasing rewrites SHAs outright -- so a range captured earlier records hashes
   that no longer exist, and nothing downstream will catch it.

2. For each remaining commit, pull its real SHA (short form), author, and
   full subject + body: `git log -1 --format='%h|%an|%s%n%b' <sha>`. Derive
   `type` from the commit's conventional-commit prefix, falling back to
   `other`.
3. Write `subject` as a clean, readable release-note header (not required
   to be verbatim) and `details` as 1–3 paragraphs at the same technical
   depth as the commit body. Strip any `Co-Authored-By` / `Claude-Session`
   trailer lines.

   **Never name a tier hostname in an entry's text**:
   `acc.backend.linkeddata.open-regels.nl`, `backend.linkeddata.open-regels.nl`,
   `acc.keycloak.open-regels.nl`, `keycloak.open-regels.nl`,
   `acc.cpsv-editor.open-regels.nl` or `cpsv-editor.open-regels.nl`. The
   changelog is bundled into the frontend, and the frontend deploy workflows
   refuse a bundle that contains one of them
   (`scripts/runtime-config.mjs --check-dist --forbid`). Name the tier instead,
   for example "the acceptance backend".

4. Order `commits` **descending** — most recent first.
5. Determine `scope` per step 2 below. Set `status: "Upcoming"`.
6. **Show the drafted entry to the user and get confirmation before adding
   it to `changelog.json`.**

### 2. Cross-check scope against what actually changed

```bash
PREV=$(git log --grep='^chore: bump release' -n 1 --format=%H)
git diff --name-only "$PREV"..HEAD -- packages/
```

Map touched top-level dirs to a scope:

- only `packages/frontend/**` → `frontend`
- only `packages/backend/**` → `backend`
- both → `both`
- `packages/ropa-site/**` changes don't affect this decision — that
  package has no `package.json` and is never version-bumped; if a release
  touches only ropa-site, there is nothing to bump here (its own
  path-filtered workflow deploys it independently of any release cut).
- `packages/dso-map-site/**` does not affect it either. Its `package.json`
  stays at `0.0.0` and is never bumped, but the site does show a version: its
  `vite.config.ts` reads the **root** `package.json`, so the footer of
  dso.open-regels.nl shows the LDE release. Both its deploy workflows include
  the root `package.json` in their path filters, so the bump commit redeploys
  it on ACC and the promotion redeploys it in production, and its footer moves
  to the new version with them. There is nothing to do for it here.

If the declared `scope` doesn't cover what changed, **stop and warn** the
user with the specifics and ask how to proceed — same split-entry
resolution options as `ronl-business-api` (separate entry for unrelated
leftover work vs. widen scope to `both` for genuinely-combined changes).

### 3. Flip the released entry to Released

Set `"status": "Released"`. No separate color fields on the commit-format
shape — `Changelog.tsx` derives the badge/border color from the `status`
string itself. Do not add color keys to a commit-format entry.

### 4. Bump the in-scope package.json files and the lockfile

Set `"version"` by hand in each in-scope `package.json` **and** in the matching
entries of the root `package-lock.json`:

- `package.json` (repo root) — **always**
- `packages/frontend/package.json` — only if scope is `frontend` or `both`
- `packages/backend/package.json` — only if scope is `backend` or `both`
- `package-lock.json` — the top-level `version`, `packages[""].version`, and
  `packages["packages/<ws>"].version` for each workspace bumped above

Leave an out-of-scope package untouched — its version legitimately lags at the
last release that changed it, and that is true of its lockfile entry too.

**Do not use `npm version`.** It coerces its argument to strict SemVer, and a
zero-padded CalVer month is not a valid SemVer numeric identifier — so
`npm version 2026.08.3` silently writes **`2026.8.3`**, to every file it
touches. That was tried during the v2026.08.3 release and reverted. There is no
flag to disable the coercion. `npm pkg set version=...` preserves the string but
does not touch the lockfile, so it solves only half the problem.

**Why the lockfile is called out.** This step used to name only the
`package.json` files, so no release ever updated the lockfile. Through
v2026.08.2 it still recorded the root at `1.9.13` and `packages/backend` at
`0.1.0`, while every `package.json` in the repo had reached `2026.08.2`.

The drift is not fatal: `npm ci` validates dependency satisfiability, and the
root depends on its workspaces by path rather than by version range, so those
`version` fields are never checked — it exits 0 either way (verified against the
drifted state). But the lockfile is what CI installs from and what SBOM, audit
and provenance tooling reads, so all of it reported the wrong versions — and the
first plain `npm install` afterwards drops a spurious multi-version diff into
whatever unrelated commit follows. Re-run `npm ci --dry-run` after editing, to
confirm the lockfile still resolves.

### Regenerate the release SBOM

```bash
npm run sbom
```

Writes `docs/sbom/<name>-<version>.cdx.json` — CycloneDX, production
dependencies only, read from the lockfile without installing. **Run it after
the version bump**, because the filename carries the version, and commit it
with the release.

ICTU recommendation 10 asks for SBOMs of released versions, kept analysable:
when an advisory lands against something that shipped months ago, the question
is what that version contained, and only a document written at the time can
answer it. `.github/workflows/sbom.yml` uploads the same document as an
artifact on the promotion. Artifacts expire after 90 days on a public
repository; the committed copy is the durable one.

**The strict check is yours, here, and again on the pull request.** Confirm the
file describes the lockfile it will ship with:

```bash
npm run sbom:check
```

Run it after `npm run sbom`, and again after anything that can move the
lockfile before the commit: a rebase, a late dependency merge, a manual
`npm install`. It exits 1 on a missing or stale file; the fix is
`npm run sbom`. `sbom.yml` runs the same check on the release pull request,
the one that changes this version's file, and re-runs it on every push to
that pull request. On the promotion it only asserts the file exists: a
promotion carries commits merged after the release, so drift there is a
warning, not a failure. Until #255 nothing ran the strict check at all, and
this paragraph claimed the promotion did.

The previous release's file stays where it is. One document per released
version is the point.

### 5. Normalize formatting

```bash
npm run format
git add .
```

`npm run format` runs `--workspaces --if-present`. Skip only if it reports
no changes.

### 6. Report and hand off for acceptance

State: the version and scope, which package.json files were bumped (and
which were deliberately left behind), how many commits the entry covers.

**Stop here.** Do not commit — per this repo's standing rule, wait for the
user to accept the change (or explicitly ask you to commit). When they do,
commit message format: `chore: bump release to v<released-version>`, no
Co-Authored-By line, committed with plain `-m` quoting or `git commit -F <file>`
(never a heredoc, never `@'...'@`).

### 7. Land the release through a pull request

`acc` is protected by the `acc supply-chain gate` ruleset, which requires a
pull request and a passing `audit` check. A locally created bump commit has
never been through CI, so **the old flow -- `git checkout acc` followed by
`git merge --ff-only` and a push -- is rejected outright.** Do not work around
it: the gate applies to releases like everything else, and bypassing a
verification gate is never a step in this task.

```bash
git push -u origin <working-branch>
gh pr create --base acc --title "chore: bump release to v<version>" --body "..."
```

- **Merge with a merge commit. Squash and rebase are disabled repo-wide.**
  The changelog entry names each commit by its SHA, and _both_ alternatives
  rewrite those hashes: squashing collapses the commits into one, and rebasing
  replays them as new commits -- deceptively, since it preserves the commit
  count while replacing every hash. Either leaves the entry pointing at commits
  that do not exist on `acc`.

  ```bash
  gh pr merge <n> --merge --delete-branch
  ```

  Rather than rely on anyone remembering that, this repository allows merge
  commits only (Settings -> General -> Pull Requests), and the ruleset pins
  `allowed_merge_methods` to `["merge"]` as well. GitHub's default button is
  otherwise "Squash and merge", so a single absent-minded click would orphan
  every SHA the entry cites.

  A side effect: Renovate's dependency pull requests land as merge commits too.
  That costs nothing -- `--no-merges` in step 1 excludes the merge commit, and
  the underlying update commit is what the entry should name anyway.

- Report the pull request URL and let the human merge it. The release is
  audited before it lands, which is the point of the change.
- **Merging the pull request pushes `acc`, which triggers the acceptance
  deploys.** There is no separate "ask whether to push" step any more --
  merging is the push.
- Afterwards, clean up and sync local:

  ```bash
  git checkout acc && git pull --ff-only
  git branch -d <working-branch>
  ```

  Use `-d`, not `-D` -- it only succeeds when the branch is fully merged. If it
  refuses, stop and investigate rather than forcing it.

- **Then check the GitLab mirror**, which the merge has just left behind:

  ```bash
  npm run check-mirror
  ```

  Every gate in `docs/the-gate-has-teeth.md` runs on GitHub Actions. The
  `gitlab` remote is outside all of them and is pushed by hand, so it drifts on
  every merge -- and a mirror nothing checks is not a backup, it is a second
  place for content to be. A release is the point where that is worth
  reconciling. This mirror had drifted 114 commits behind on `acc` and 253 on
  `main` before its last reconciliation.

  The check never pushes. It prints the exact command, which is a human's to
  run -- the same rule that governs every other write to a shared branch.

  It prints the _remote-tracking_ form rather than `git push gitlab acc`:

  ```bash
  git push gitlab origin/acc:refs/heads/acc
  ```

  Local branches drift, and the short form sends whatever the local branch
  happens to be. This repository's local `main` sat at a four-month-old merge
  node that `origin/main` had never contained.

  It also distinguishes **behind** from **diverged**, which a commit count
  cannot -- "253 behind" and "18 ahead and 306 behind" both read as "stale".
  Behind is one fast-forward; diverged means the mirror holds commits GitHub has
  never seen and needs archiving first, as `ttl-editor`'s did in September 2026.

  It cannot run in CI, and that is a property of the mirror rather than a gap
  here: the `gitlab` remote lives in `.git/config`, so an Actions runner has no
  such remote, no key for it and no route to it. Run it where the push happens.

- **Confirm the branch is gone from the remote too.** `gh pr merge
--delete-branch` removes both copies, and this repository has
  `delete_branch_on_merge` enabled so a merge through the GitHub UI does the
  same. But a release merged some other way leaves the remote branch behind:

  ```bash
  git fetch origin --prune
  git ls-remote --heads origin '<working-branch>'   # expect no output
  git push origin --delete <working-branch>          # only if it survived
  ```

  A stale merged branch is harmless alone. They accumulate, and each one makes
  it harder to see which branches are genuinely in flight -- which is the
  question step 0 has to answer at the next release.

### 8. After the promotion: pin the compose stack

`deploy/compose/.env.example` pins the images an organisation runs
(`LDE_BACKEND_IMAGE`, `LDE_FRONTEND_IMAGE`, `TTL_EDITOR_IMAGE`, and for the
opt-in profile `rba` `RBA_BACKEND_IMAGE` and `RBA_FRONTEND_IMAGE`) by tag and
digest. A `<version>` tag and its digest exist only once the promotion's
publish run (`images.yml` on `main`) has finished, so this step comes after the
promotion, not with the release pull request:

```bash
docker buildx imagetools inspect ghcr.io/open-regels/lde-backend:<version>
docker buildx imagetools inspect ghcr.io/open-regels/lde-frontend:<version>
```

Set each line to `<image>:<version>@sha256:<digest>`, and set the same
`lde-backend` value as the `default:` of `backend-image` in
`.github/actions/lde-stack/action.yml`: consumers of the stack action start
that backend, and a support test (`stack-action.test.ts`) fails when the two
pins differ. `TTL_EDITOR_IMAGE` comes
from `ttl-editor`'s own promotion: wait for its publish run, read
`ghcr.io/open-regels/ttl-editor:<ttl version>` the same way, or leave that line
as it is when the TTL editor was not released. `RBA_BACKEND_IMAGE` and
`RBA_FRONTEND_IMAGE` likewise come from `ronl-business-api`'s own promotion:
wait for its publish run, read `ghcr.io/open-regels/rba-backend:<rba version>`
and `ghcr.io/open-regels/rba-frontend:<rba version>` the same way, or leave
both lines as they are when RBA was not released. `acc` changes only through a
pull request, so this is its own small one to `acc`
(`chore(compose): pin the images of v<version>`), with a body. The pins land
after the promotion, so `.env.example` in a release tag still pins the previous
release; the organisation guide's "Upgrading" has operators read the digests
with `imagetools inspect` instead.

### Why steps 0 and 7 changed

Through v2026.08.3 step 7 fast-forwarded `acc` locally and asked separately
about pushing. That stopped working on 2026-08-29 when `acc` gained a ruleset
requiring a pull request and a passing `audit` check -- enforcement introduced
by the supply-chain pinning work, documented in `docs/the-gate-has-teeth.md`.

Step 0 was added at the same time, for a different reason: enabling Renovate
meant dependency pull requests now arrive continuously, and the v2026.08.4
release had to reconcile five of them before it could compute a commit range
that stayed valid.
