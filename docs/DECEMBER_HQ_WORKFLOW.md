# December pilot: Ramp / HQ workflow

Decision (8 Dec 2026): Ramp captures and uploads; HQ reviews and approves. Pilot mirrors only December documents from JetRead. No operational records are deleted before a backup and explicit reset.

## Increment 1: root intake contract
- POST /api/vision/intake accepts one multipart file and a client-generated UUID submission_id. Retry the same ID with the same bytes. Only HTTP 202 with accepted:true means the original is durably staged.
- GET /api/vision/intake returns bounded metadata, not original bytes. Operators see their own submissions; owner/reviewer sees the organization's queue.
- Source is validated by existing MIME and SHA-256 helpers. Staging is service-role-only. No AI or approval is invoked by submission.
- Schema was initially drafted; the applied migration is now supabase/migrations/20261208111051_billy_hq_intake_workflow.sql.
- Route is disabled unless the service-only database rollout allows the account. Keep it disabled until migration, worker, HQ review, archival and tests are complete. Existing scan workflow is unchanged.

## Increment 2: leased root processing (branch only)
- Existing worker authentication protects /api/vision/intake-run. An independent draft cron schedule prevents root processing from starving attachment jobs.
- One active root claim at a time; ten-minute recovery lease and at most three attempts. Original bytes and uploader identity remain immutable; compare-and-swap completion uses the lease token.
- Existing extract() pipeline uses Hydrogen/adaptive for root images, full server-side verification, stable intake UUID, and a persisted intake marker. A retry can recover a previously committed extraction without a second AI call.
- Uncertain/multiple-document images and all PDFs await HQ layout/classification handling for now. This is intentionally conservative until the existing PDF separation and nested flows are connected. They are not approved or dropped.
- Original bytes remain in service-only staging, not yet in the final private archive. Database/cron draft still needs execution and verification in a development environment.
- Existing test harness uses VM parsing of index.ts; intake code is inline to retain compatibility. Added five worker tests.

## Increment 3: HQ review and approval (branch only)
- Ready root jobs can be reopened in the existing Field Jar with the stored original and extraction evidence. No re-extraction is triggered.
- Server checks current owner/reviewer role, tenant, original uploader, stable intake marker and source hash. Legacy approval remains creator-scoped. The original uploader stays created_by; HQ actor is approved_by.
- Approved jobs remain visible until the exact source has been linked to the private archive. An interrupted archive can be retried from HQ; staged bytes are cleared only after linkage.
- The HQ Pending Documents panel is enabled only with the feature flag and an authorized role. Failed/classification/PDF entries are displayed but cannot yet be corrected from this panel. Root upload UI and PDF/nested handling remain outstanding.
- Other existing operational permissions (organization fixes, financial reconciliation, child documents and deletion) still need review before release.

## Increment 4: Ramp capture and upload
- Existing crop/QuickScan confirmation hands the final file to the intake route instead of starting extraction. QuickScan no longer forces the type screen when intake is enabled.
- Success only after HTTP 202, accepted:true, and matching UUID. The user can close Billy or scan another immediately after receipt. Failed/unknown responses retain the same file and submission UUID in memory for retry; no automatic legacy fallback after any upload attempt.
- Feature state is explicit: wait for server capability if unknown; retain legacy flow if explicitly disabled before submission. No new extraction call on Ramp intake.
- This increment does not persist unconfirmed files across a browser restart. The UI warns before leaving, and requires explicit confirmation to discard a failed upload.
- PDFs and nested handling, database migration, live verification and reset remain outstanding.

## Next implementation gates
1. Generate and validate migration in a development database. Add a leased claim function and extend the existing authenticated scheduled worker; avoid starvation of attachment jobs. Preserve Hydrogen/adaptive defaults for roots and existing attachment behavior.
2. Persist results with stable submission ID and original hash. Keep classification ambiguity, multi-page PDF and nested-document cases in HQ, never silently merge or drop pages. Recover after interrupted extraction without duplicating document records. Retain the source until securely archived.
3. HQ review details: reconstruct the existing extraction result for the Field Jar, including cross-checks, confidence arbitration and exact source. Add queue count, manual classification, review, retry and error surfaces. Preserve original extraction for audit.
4. Enforce owner/reviewer authorization server-side for review, recheck, approve and original archival; preserve uploader identity and distinct approved_by. Check tenant scope, concurrent approval CAS, attachment/parent ownership, organization fixes and financial reconciliation. Do not grant blanket write access.
5. Route Ramp upload to intake with acknowledgement only after persistence. Add same-ID retry, visible upload failure, no approval or waiting for AI. Keep legacy capture flow until new route is ready.
6. Test with separate accounts and closed PWA, network interruption, failed classification, duplicate retry, concurrent approval, cross-tenant access, original hash, multi-page and attached documents. Verify actual live worker and UI before pilot.
7. Back up test records and statistics; clean reset only immediately before December import. Email ingestion and Skylegs verification follow separately.

No production data, role assignments, deployment settings or existing extraction logic changed in increment 1.

## Increment 5: PDF background processing and HQ exception handling
- Native single-page PDFs proceed through classification. Multi-page PDFs are grouped with the existing mapping endpoint and a pinned PDF parser. Confirmed single-document PDFs remain unchanged; confirmed separate groups are queued atomically. The full original remains in the split parent and must be retained for audit/reset.
- PDFs with uncertain boundaries or overlays remain in HQ attention. HQ can view the exact original, retry failed jobs, or classify a confirmed single document; a profile override cannot bypass a multi-document warning.
- Automatic nested overlay separation and reviewer handling of attached child records still require integration. Keep the feature disabled until that and the real database/Edge smoke tests are complete.
- Rollback branch: rollback/pre-hq-workflow-2026-12-08 (ead10af08c4e6cac89fe667b724b811c1f0f5438). Set the service-only rollout mode to off to stop new intake; never delete staged uploads during rollback.

## Increment 6: durable nested attachments
- Confident overlay geometry on normalized JPEG or bounded PNG is cropped in the worker, with the full source retained. The plan and child files are staged transactionally before primary extraction; no child can run before its parent is approved and archived.
- Child extraction uses the existing parent_document_id relationship, and HQ reviews both parent and attachment. The submitting account remains the creator.
- EXIF-bearing JPEG, WebP, PDF overlay and ambiguous layout cases remain in HQ attention. Actual decoder compatibility, database RPCs and the full two-device workflow require live verification before activation.

## Increment 7: reversible rollout
- Service-only `billy_intake_rollout` row, mode off / owners / all. Default off. Owner-only mode is for the initial two-device test; other users keep the existing workflow.
- Disable with `update public.billy_intake_rollout set mode='off' where id=1;`. This stops new intake and the root worker, but does not delete staged uploads. Re-enable to resume.
- Pending intake records are restricted to HQ via the Data API; the legacy direct extraction and approval routes reject operators when intake is enabled for everyone.
- The all-account rollout must wait for actual separate-account permission verification, including financial allocations and vendor-organization RPCs. Existing owner-only financial actions are intentionally not widened without checking those database rules.

## Database verification (8 Dec 2026)
Applied additive migration `20261208111051_billy_hq_intake_workflow.sql` to Billy with mode off. Verified worker and legacy cron active; authenticated role cannot read staged payloads or claim jobs. SQL smoke test in a rolled-back transaction checked root claim, nested stage, parent-before-child claim, and atomic PDF groups with source retention; intake table remained empty. This does not constitute a real AI/browser end-to-end test. Owner-only rollout is the next test stage. All-account rollout and destructive reset are separate operations.
