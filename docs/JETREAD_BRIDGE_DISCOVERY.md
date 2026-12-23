# JetRead Bridge — discovery and A0.1 preflight
## Observations (December pilot)
Authenticated, same-origin GET requests observed and tested in the browser:
- `/api/documents?hints=1`: inventory array (708 records at discovery); a December date filter returned 199 unique records, 145 line items, 52 payments, 2 statements. Two attached records and one confirmed duplicate account for the difference with the 196 displayed in Review Queue. The earlier manual count of 198 is not authoritative.
- `/api/documents/{id}/photo`: verified JPEG full-frame and PDF signature. Full-frame retrieval is not proof of byte-for-byte identity with the original uploader file; recompression, rotation, shared photos, and PDF page groupings remain possible.
- Inventory provides identifiers, filenames, dates, vendor/amount/currency/reference, classification, aircraft/flight/airport, masked card last four, payment associations, attachments, duplicates, confidence and review status. Richer individual metadata and crop geometry remain unverified. No credentials or real document identifiers are included here.
- Payment edges are not always one-to-one. Track physical source equivalence separately from accounting/individual paper identity. Legacy tracker marks are hints, not identity authority.

## A0.1: read-only operational boundary
Install the separate `tools/jetread-audit-bridge.user.js` script in Tampermonkey. It has no third-party dependencies and runs only on the authorized JetRead host. Select December, **Scan & hash**, then **Open Billy HQ**. In the authenticated Billy tab, authorize manifest transfer. If the browser isolates tabs or blocks the popup, use **Save manifest** and **Open local manifest** in HQ Uploaded Documents → Audit Lab.

The script retrieves each source sequentially using the existing authenticated same-origin session, verifies basic content signatures, caps each file at 10 MiB and hashes the bytes. No file changes, no extraction and no external transmission occur on scan. The manifest contains a limited field allowlist, source MIME/length/hash or retrieval failure, never raw files, cookies, or bearer credentials. The bridge sends the manifest to the exact Billy Cloudflare origin only after explicit HQ request using an origin/source/challenge-checked browser message. If the browser closes or reloads, in-memory scan state is lost; pause/resume works while the tab remains open. Do not treat local manifest files as public artifacts.

HQ calls the existing authenticated vision service from Billy's own origin. Server requires owner/reviewer membership, scopes all reads to the authenticated organization, caps request/inventory sizes, and compares document, intake, and attachment job hashes. It returns read-only candidates and initial comparisons. The endpoint does not accept a file or mutate data. Metadata hints cannot authorize skipping or staging a source. Exact source candidates are still provisional logical matches. Duplicate/attached/shared-source/family cases are withheld.

## Acceptance gates prior to bulk intake
1. Authenticated browser handshake; test fallback if cross-window messaging is isolated by browser policy.
2. Scan all currently available December records; every record gets an explicit outcome, including failed and unsupported files.
3. Reconcile exact hashes against records and queued jobs; investigate shared photos, transformed images, and unresolved Billy records. Do not infer missing source identity from different hash alone.
4. Verify the validated reference set and field semantics. JetRead reviewed is a comparative reference, not ground truth. Billy-native and reviewed comparisons are distinct. Fields absent in JetRead are not failures.
5. Next increment: persistent mapping and audited batch intake, server-side revalidation of bytes, organization-level atomic deduplication, bounded job scheduling, retry/worker diagnostics, immutable benchmark snapshots. No bulk enqueue until these are verified.
6. Extend processing inspector, targeted evidence verification, field trend clustering, and versioned selective reprocessing without historical overwrites.

No real company records, source bytes, credentials, or tracker backup belong in the repository or CI artifacts.
