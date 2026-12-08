# December parallel pilot — preparation and controls

## Scope
- Evaluation period: December 1–31, 2026, Europe/Bucharest. Backfill eligible December source documents before daily mirroring.
- JetRead remains the operational reference during the evaluation. Billy receives the same original document, not a reconstruction of JetRead's extracted fields.
- Keep an operator-controlled manifest of source references, original hashes, received time, service/document date, processing outcome and both systems' reviewed outputs. Do not copy company documents, IDs or extracted financial data into this repository.
- Separate a submission (one source file) from a logical document (one invoice, slip, release, etc.). A nested photo or multi-document PDF can produce several logical documents. Record the expected logical count and preserve relationships.
- Email-arriving documents and Skylegs verification are not implemented integrations yet. During the pilot, associate them manually using the reviewed source and flight records; flag unresolved relationships rather than guessing.

## Pre-pilot snapshot
A privileged SQL-only snapshot is stored in private.billy_pilot_snapshot. It holds the pre-pilot document records, both queues, cross-check audit, financial relationships and events, vendor/card configuration, benchmark history and storage metadata. Every relation has a count and digest. RLS is enabled, and public, anon, authenticated and service_role have no table grants. Never place the payload in GitHub or browser storage.
This is a same-project relational snapshot, not an independent disaster recovery backup. Storage metadata is not the original file content. Retain all original objects and staged payloads; do not delete objects based on an apparent lack of references after a reset. Obtain a secure separate copy of the bucket before permanent file removal. The current source version is preserved at rollback/pre-december-pilot-2026-12-08; pre-HQ website and deployed backend snapshots remain available in the prior rollback branches.

## Reset gates (not executed automatically)
1. Confirm every existing document is in the intended pre-pilot cohort. Stop both intake and attachment claims, block uploads during the cutover, and wait for active leases to finish. Changing only the intake mode does not stop the old attachment worker or the old upload path.
2. Take a final consistent snapshot at the actual reset, compare source counts and digests, and validate the original-object references. Preserve the staged sources and never delete storage objects in the reset. Retain benchmark history independently.
3. In an explicit transaction, clear only the designated document-related rows, respecting foreign keys and dependent financial/cross-check events, both queues, and child-before-parent relationships. Do not truncate tables or delete memberships, users, organizations, vendor directory, cards, fleet or model settings. Review event retention and cascade effects before executing. Existing vendor/card associations are kept as configuration unless explicitly identified as synthetic.
4. Verify zero active document rows, zero intake/attachment jobs, no dangling active financial links, unchanged original-object count and unchanged configuration. If verification fails, roll back.
5. Resume owner-only intake and upload one representative pilot document. Verify archive and approval, then check separate operator and reviewer permissions before enabling wider rollout. Do not proceed to all-account mode until cross-account organization and financial actions are tested.
6. Restore a snapshot through a privileged, reviewed transaction with dependency-aware insertion order and explicit sequence handling if needed. Do not restore over newer pilot data without a collision/reconciliation plan.

## Comparison metrics
Use a human-reviewed source as ground truth; JetRead is a comparator, not automatically correct.
- Coverage: original files received / eligible manifest files; count expected vs produced logical documents, missing or extra records, nested relationships and duplicate rates.
- Field accuracy: correct pre-review values / eligible ground-truth fields. Track missing fields separately and include false-green rate (incorrect initially green values / all initially green values with ground truth). Define date, decimal, currency, airport and vendor normalization rules in advance.
- Correction workload: number of changed fields and documents requiring any correction / reviewed documents; count unresolved associations separately.
- Timing: confirmed upload to ready, ready to approved, hands-on review time measured separately from waiting, and end-to-end time. Report medians and p90 with sample counts.
- Reliability: first-attempt success, retries, failed/held submissions, original-file archive completeness, duplicate records and dropped documents.
- Financial accuracy: compare approved amounts and currencies, payment evidence and invoice/slip matching; measure false matches and missed matches, do not mix currencies in totals.
- Cost: actual provider usage charges where available, divided by successfully reviewed logical documents; report unknown/unavailable charges as missing, not zero.

Report every denominator and distinguish live pilot data from older development benchmarks. Preserve pre-review extracted values and confidence before correction. Do not change the default extraction model, processing configuration or comparison definitions silently mid-pilot; log any change and report results by version.

## Current limitations
Owner-only mode is active. The first simple uploads completed; real PDF batch, nested photo, interrupted connectivity, separate-account and cross-account financial/organization workflows still need end-to-end testing. Ambiguous PDF overlays are retained for manual inspection. Email and Skylegs are not connected in this workflow. The new snapshot schema is additive; no documents are removed by this commit.

## Cutover completed — December 8, 2026
The owner authorized removing the proof-of-concept documents. A single transaction locked document-related write targets, verified the existing snapshot against the live cohort, checked for running extraction jobs and created a final private snapshot before deleting. Nested documents were deleted before parents. Financial deletion-trigger events were also archived privately. All checks passed and the transaction committed.

Independent post-commit verification: 0 live documents (previously 35), 0 intake jobs, 0 legacy attachment jobs, 0 financial links, 0 financial allocations and 0 document cross-check rows. Both worker schedules remain active and intake remains owner-only. All 22 private storage objects, 12 vendors, 25 configured payment cards, the existing owner membership, 10 benchmark runs and 32 benchmark telemetry rows were retained. The final snapshot has 200 rows across 17 relations with matching counts and digests. The snapshot identifier is available in the private snapshot table using the label `december-pilot-final-before-reset`.

No original storage files were removed. The reset did not change application code or extraction configuration. This is a verified same-project relational snapshot, not an off-site backup. The actual December import and separate-account role verification are still pending. Do not mix the retained proof-of-concept benchmarks with live pilot metrics.
