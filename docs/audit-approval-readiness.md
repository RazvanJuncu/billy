# Audit Lab: approval readiness and bounded canary

The December bridge manifest is reviewed reference evidence, not ground truth or OCR. Billy retains its native extraction and distinct reviewed fields. This release adds read-only approval planning and a single-document, explicitly HQ-confirmed canary. Unattended approval, bulk approval, arbitrary field overwrites, automatic application of reference-only data, and automatic pairing of canary documents are **not enabled**.

## Report and verification

- Source normalization is cached in request-local weak maps. The same source and Billy field sets are reused for reconciliation, engineering and finance. An unchanged manifest has no second planning pass.
- A compact view of the existing canonical approved expense selector provides typed money and dates without running unrelated airport/payment presentation work.
- A pending record is a canary candidate only when the reviewed logical reference and complete physical family are uniquely matched, the migration receipt and ready job agree, original fingerprints agree, role and category agree, typed monetary amounts agree, native print evidence corroborates identity, applicable normalization and extraction gates are clear, and no known competing expense or payment/family relationship requires a group decision.
- Missing service context is not presumed to be missing printed data. Proposed JetRead reference values, corroborated prior independent reads, accounting categories, and completed-registry context carry separate provenance and are not written. Native conflicts, actual missing printed fields, uncertain VAT and duplicate risks are grouped by their specific blockers.
- A payment is not an expense. Group validation proposals require exact endpoint correspondence, a confirmed reference relationship, matching full payment money and no existing conflicting link. Partial/multiple/ambiguous payments are not approved automatically.
- The second migration view separates exact complete existing families, metadata-only support, unresolved sources, and admission-policy new candidates. A pre-cutoff source without a matching candidate is only an investigation target: transformed manual uploads still have to be excluded.

## Canary

1. Refresh the financial report and validate up to three canary candidates. Validation re-reads the live organization-scoped inventory and runs the actual approval handler with an empty manual-confirmation list. The handler returns before any approval or other mutation. It checks final canonical money and unchanged native data without calling a model.
2. Once migration admission is paused and there are no pending/leased/failed transfers or queued/running intake jobs, a reviewer may explicitly confirm **one** validated canary. The server recomputes eligibility and the scoped evidence digest and re-runs every approval gate. Any mismatch or warning blocks the write. A successful confirmation creates one ordinary approval and archives the staged original through the existing path. It records distinct audit provenance and does not create vendor learning, payment links or flight assignments. Recovery of an original after a storage interruption remains available through the existing archive path.
3. Reconcile again before another canary. An uncertain transport response must be investigated, never blindly retried.

This is not a general approval policy. Group execution, reference enrichment persistence, historical source identity resolution and unattended approval require separate verification and authorization. A local replay and regression tests cannot substitute for authenticated live canary acceptance.
