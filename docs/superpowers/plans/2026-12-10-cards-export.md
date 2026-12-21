# Cards and export implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement task by task after design approval.

**Goal:** Stable family card numbers, controlled visibility, matching Excel/photo exports, and year-only birth display.

**Architecture:** Persist issued numbers separately; share export row selection and filenames; enforce visibility on the server. Clean legacy values and photo references as a coordinated operation.

**Tech Stack:** Next.js 16.4, React 19, SQLite/D1, xlsx, existing ZIP writer and photo adapters.

**Spec:** ../specs/2026-12-10-cards-export-design.md

## Global constraints
- Read installed Next.js guides before edits.
- Preserve family membership and photo ownership during cleanup.
- Never change an issued number silently.
- Use an independent consecutive employee counter; general beneficiary sequence identifies photos only.
- Sons use S1/S2 and daughters D1/D2. Review suspected sex/relation mismatches before issuing suffixes.
- Export photo paths using a printer-supplied directory, defaulting to photos/; image basename uses general sequence.
- Show/export birth year only; retain available dates internally for ordering.

## Review focus
- Same birth year and incomplete dates require review rather than guessed child order.
- Concurrent numbering must not duplicate or overwrite numbers.
- Hidden numbers must not leak through response payloads or filenames.
- Missing images must not shift filenames relative to spreadsheet rows.
- Undo history and legacy files must not restore removed card values.

### Task 1: Numbering and cleanup
Files: lib/schema.js, lib/db-node.js, db/schema.sql, lib/cards.js (new), tests/cards.test.mjs (new), scripts/card-cleanup.mjs (new).
- [x] Write failing tests for the exact confirmed example and family suffixes, validation failures, stable reruns, and concurrent issuance.
- [x] Add versioned schema changes for issued numbers, unique constraints, family numbering metadata, and per-entity visibility; mirror schema in db/schema.sql. Ruling: this release targets the Docker server, not D1 deployment.
- [x] Implement preview and atomic issue functions; reject ambiguous families and stale previews.
- [x] Implement cleanup with file-reference preflight and verification, including search keys/history/legacy data. Private recovery backups remain outside operational data.
- [x] Run targeted tests against temporary databases and temporary photo storage, then verify no legacy values remain in the intended scope.

### Task 2: Permissions and UI
Files: lib/auth.js, lib/entities.js, app/companies/actions.js, app/companies/CompaniesClient.js, lib/beneficiaries.js, app/api/review/route.js, app/review/ReviewBoard.js, app/review/ui.js, app/review/EditDrawer.js.
- [x] Write failing tests for entity visibility and administrative issuance guards.
- [x] Add per-entity visibility switch and administrative numbering preview/action.
- [x] Add card column/cards respecting server visibility, sanitize previous field values, and display DOB year in tables/cards; retain editing dates to preserve ordering precision.
- [x] Verify unauthorized requests omit numbers and controls; verify year-only display preserves internal ordering data. Browser API checks: entity hidden/403 before enable, visible/200 afterward.

### Task 3: Exports and final verification
Files: lib/review-export.js (new), app/api/review/export/route.js, app/review/ReviewBoard.js, tests/review-export.test.mjs (new).
- [x] Write failing tests matching spreadsheet image filenames to ZIP entries with filters, order changes, missing photos, and duplicate sequences across entities.
- [x] Implement shared export manifest and optional card inclusion; ZIP includes matching Excel and missing-photo report.
- [x] Replace export link with Excel/photos choices and authorized include-card checkbox.
- [x] Run npm test and npm run build, inspect relevant UI, and report verification plus deployment command. Browser fixture issued five cards for two employees and returned 200 for all three export formats.

## Review and rulings
- Independent reviewer checked issuance concurrency, export permissions, path alignment, and deployment/cleanup scripts. Printer-path instructions now explicitly explain moving the contents of photos to the chosen directory.
- Ruling: keep work in the user's current checkout and deliver a code-only deployment command because the user requested a publish command; do not merge/push or change the live database from this session.
- Ruling: photo exports with cards retain sequence-based filenames and add card values to the ordered index, avoiding any break in photo references.
- Ruling: extend authorized photo serving to PNG/JPEG/IMG as well as WebP; browser fixture exposed that the previous route rejected valid uploaded formats.
- Ruling: publication cleans operational legacy values only; private recovery backups are retained and documented. It does not reapply the obsolete 169-row correction manifest.
