# Audit Lab A0.4 — autonomous intake and comparison
## Working flow
1. Update the existing Tampermonkey bridge to 0.4.0 and refresh both tabs. Load the saved December manifest on JetRead; open Billy HQ, authorize the bridge. JetRead remains read-only. Source tab refresh restores its unexpired, previously authorized invitation in that tab. Invitations expire after four hours and can be revoked explicitly.
2. Run reconciliation with the verified cutoff. Select **Run / resume three-source canary**. A persistent batch stores the server-derived eligible work list and immutable normalized manifest. The server grants one four-minute transfer lease at a time; the browser verifies the actual bytes and sends a lease-specific upload. Receipts commit with the ledger. An uncertain network response cannot create a second root; expired leases are recovered, with three attempts and at most one explicitly requested retry cycle.
3. Refresh migration status. The server enforces three physical sources before the explicit bulk unlock, and requires completed logical family counts. Inspect canary extraction and split/nested documents first. No automated approval or assignment.
4. **Run / resume bulk pipeline**. Keep the JetRead and Billy tabs open. On reload/reconnection, authorize the same manifest and resume; already staged receipts are skipped. Five queued/running source families provide backpressure. Three exhausted transfers or three failed/needs-type families pause admission. A configurable recorded-native-token threshold (default 500,000) also pauses admission. These are not provider cost limits; tokens from classification, verification and other calls may not be included, and queued calls can continue after pause. The client waits up to 20 minutes for a blocked queue before requiring a resume.
5. **Refresh engineering audit** groups recurring symptoms by field, family cardinality, duplicate evidence, context, internal VAT/arithmetic and payment links. Existing possible duplicates and weak-evidence holds remain protected. Strong complete one-to-one metadata support is a triage signal, not proof of duplicate bytes. Shared photos require mutually unique native evidence to pair logical records. Native/approved comparisons are separate. Billy-only fields are not treated as missing JetRead ground truth.
6. **Verify disputed fields with AI** explicitly authorizes up to 30 additional provider calls per batch. Only uniquely matched migrated logical documents with a ready/done job are eligible; the source hash and bytes are verified before the call. Gemini receives only the exact logical source and target field names, without JetRead or Billy values. Separate persisted readings compare both systems after the call; a match is evidence, not proof. Proposed corrections require HQ acceptance; nothing is written to extraction/review fields. Provider failures stop that run; a reservation prevents double billing on repeated requests for the same evidence revision. A different evidence revision can be read separately under the same cap. Unavailable originals and historical non-batch records are not sent to the paid verifier.
7. Use the processing inspector for existing classification, normalization, stored warnings, inference telemetry, usage and job attention. Raw provider responses are not recorded. Export private regression candidates, not confirmed ground truth. Reprocessing an extraction itself remains a separate controlled engineering operation; A0.4 only supports shadow targeted readings, not a fully isolated replay of the entire native extraction pipeline.
8. A0.3 cleanup remains fail-closed and batch-specific. The work list and verification history remain as provenance after rollback. Previously approved and financially linked records cannot be deleted by cleanup. AI charges are not reversible.
## Release gates
No actual bulk production migration, paid verification, approval or cleanup during development. Authenticating and running the source canary is required before bulk admission. A browser tab must remain active for source retrieval; no cloud background JetRead credentials are stored.


## Inventory Discovery (Bridge 0.5.0)

This is a separate **read-only discovery** workflow, not an extension of a migration manifest.

1. In JetRead, expand **Inventory Discovery** and choose the audit month and recent timestamp start date (UTC). Click **Discover inventory**. The Bridge uses the same bounded authenticated GET inventory endpoint, without a document-date filter, and reports dated-month, undated/invalid-date, recent-timestamp and not-reviewed counts. Counts overlap; a recent timestamp is not evidence of the document's accounting month.
2. Timestamp fields are not part of the existing transfer protocol. Discovery checks a small explicit list (uploaded/created/updated/modified, snake_case and camelCase), reports present/valid/recent coverage and only interprets ISO timestamps with explicit timezone. Actual JetRead field availability and semantics must be checked with an authenticated scan; a missing timestamp does not imply old or new. The recent date window is UTC.
3. An existing month manifest (including one loaded with **Load saved manifest**) provides historical per-ID source fingerprints and metadata. **Load previous discovery** permits comparing all prior inventory IDs and candidate metadata, even across a browser refresh. New IDs are relative to that inventory snapshot, not inferred upload times. Records absent from a prior snapshot are flagged, never deleted. First scans without a previous full inventory cannot determine new IDs outside the dated month.
4. **Hash discovery candidates** optionally re-reads bounded source bytes for undated, recent, new or metadata-changed candidates and dated-month records without historical evidence. Hashes from prior manifests are explicitly `historical_only`, never current-byte proof; only actual successful retrieval can produce `verified_discovery`. Within a scan, successful current reads are retained across pause/resume. Candidate sets above 500 require metadata review instead of unbounded hashing.
5. **Save discovery report** exports `billy-audit-discovery/1` with allowlisted candidate fields, raw-ID inventory index, timestamp coverage and hash provenance. It contains sensitive business metadata: keep it private. Audit Lab's **Open local manifest** can display this format separately without calling a backend endpoint, replacing the migration manifest or granting upload permission. It is not accepted by transfer or staging endpoints.
6. A complete unchanged fresh migration manifest now returns `no_changes` during preview, before inventory matching or continuation RPC. Changes, removals and shared-source additions still use the existing fail-closed rules. No approval, token budget or admission change is made on this no-op.

The initial authenticated JetRead acceptance test is still required. No source timestamps have been verified against the live API in the development environment; the timestamp-coverage report is designed to make that observable.

### Targeted hashing (Bridge 0.5.1)

After updating or reloading, run **Discover inventory** again for the desired scope. In **Target source IDs**, paste one or more exact discovery record IDs (comma, semicolon, whitespace or newline separated), then click **Hash selected IDs**. The Bridge validates every ID against the current discovery snapshot before retrieving any photos, deduplicates the list, and limits it to 50 distinct IDs per action. Invalid or unknown IDs fail the entire selection without a photo request. The targeted action never falls back to the bulk candidate list; a successfully verified row is skipped on retry within the same scan. Use **Save discovery report** to export the results. Only the discovery report changes locally; no migration manifest, source authorization, upload, accounting record or AI provider is touched.

### Source-family review (Bridge 0.5.2)

The read-only plan and financial-report responses now include a separate
`source_review` worklist for retrieved hashes absent from document, intake and
attachment job fingerprints. It counts complete/partial metadata support, other
possible existing families and held/unresolved families. Strong support must be
globally unique across all manifest logical records and cannot reuse a record
already in any exact source family. Even complete metadata support does not
prove physical identity or change a migration disposition.

For manual visual comparison, select a worklist category and batch and copy the
pinned ID/SHA-256 lines into Bridge → Inventory Discovery → Source image
evidence. First discover inventory for the relevant scope. The Bridge validates
all IDs against the current discovery report, retrieves only explicit targets
(up to 50 and 100 MiB total), verifies each fresh hash and exports a local ZIP of
original bytes with an evidence index. A mismatch, invalid source, size limit or
pause stops the export without an archive. The ZIP is not a migration manifest
and contains private source images; keep it in the authorized audit workspace.
No source images are sent to HQ or persisted by this action.

The worklist's raw monetary comparison accepts explicit TL/TRY equivalence and
strict Swiss apostrophe-grouped decimal amounts. This normalization applies to
the new display-only comparison, never to the existing intake, canonical ledger,
paid verification, or approval gates. A conflicting amount remains unresolved.

### Reviewed Source Continuation (development draft)

This is a **separate one-source HQ exception**, not automatic overlap or bulk
continuation. It accepts a reviewed, post-cutoff, single-paper, nonmonetary fuel
release only, from the complete saved manifest. A reviewer attests to the exact
original hash, printed reference, vendor, date, tail, uplift station and litres,
enumerating all other matching candidate IDs and any excluded alias hashes.
No manifest row, existing extraction, payment link or approval is rewritten.
The initial scope excludes statements, monetary invoices, drafts, attached
documents and all multi-paper sources. Canonical alias handling is intentionally
limited to a PDF with positively matching fuel metadata and an alternate image;
the duplicate alternative stays blocked. Unknown or contradictory identity
remains held. The reviewer must compare originals and flight/dispatch evidence;
the server does not independently read the pixels in preview.

The Audit Lab button accepts an explicit JSON review (no default attestation):
```json
{"sha256":"<exact source hash>","token_limit":2400000,"evidence":{"attested":true,"reference":"<printed reference>","vendor":"<saved vendor>","date":"2026-12-20","registration":"YR-TEST","airport":"LRBS","litres":500,"alias_hashes":[],"candidate_ids":[]}}
```
The sample is synthetic, not an authorization. The absolute token ceiling
must be based on the fresh recorded baseline and cannot exceed its value plus
125,000, the configured threshold, or a previous reviewed ceiling. Each source
needs 42,000 remaining recorded-token headroom. A prior queued/running job
(including quarantined children), unfinished transfer, unresolved reviewed
family, or missing/stale evidence blocks admission. At most three receipts
per batch; the existing bulk unlock does not override this limit. No paid
call happens during preview or receipt confirmation. Confirmation leaves the
batch paused. A separate authorized resume uses the existing lease controller;
the reviewed stage verifies original bytes, MIME, length, manifest, current
inventory and full decision, stores immutable private evidence and queues one
root in the same transaction, then atomically pauses the batch again. The
budget is a recorded-token planning stop, not a hard provider billing cap.

**Storage:** service-only RLS tables retain immutable review receipts (reviewer,
timestamp, expiry, snapshot, manifest/inventory, typed decision and budget)
and verified original bytes bound to the queued job. No public image access,
no user-facing evidence download endpoint yet. Evidence is not removed by
normal batch rollback; approved retention/access policy and a separately
authorized supersession process are required before deletion or replacing an
expired receipt. No evidence or customer identifiers are committed to GitHub.
Expired/stale receipts block rather than silently reset or refresh work.
The original bridge export ZIPs remain independent evidence until separately
authorized retention ingestion; this implementation retains originals when
staged, not a bulk archive upload.

SBB correspondence uses only the read-only source review worklist: exact middle
ticket token in a structured full reference, SBB issuer, validity start day,
exact CHF fare, mutually unique assignment. Payment allocation is reported
separately, and over-allocation or duplicate links are flagged. No approval
matcher, native OCR, financial ledger or link state is changed.

**Deployment gate:** `supabase/pending-migrations/audit_reviewed_source.sql` is
intentionally pending, not an applied migration. Test it against an isolated
PostgreSQL schema with the current migration chain before deployment. Apply
schema before updated edge code; missing receipt storage fails closed. Do not
resume production during development. Verify actual provider balance, clear the
prior queue through an independently authorized review, confirm the exact
source and current budget, and inspect each canary before considering the next.
