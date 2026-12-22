# Operational Intelligence v0.3 — Assisted HQ assignment

The monthly shadow audit remains read-only. Pending HQ review now returns an assisted sidecar with an evidence fingerprint and candidate-set token. Strong unique matches may preselect an operational draft; the draft is separate from extracted/reviewed OCR. Every accepted or corrected assignment is server-recomputed and committed atomically with ordinary HQ approval. Choosing or opening a suggestion does not write an assignment.

- Strong complete turnarounds supersede their two component leg candidates for preselection only. Alternate candidates require an explicit choice.
- Mission, leg and turnaround scopes are preserved. A cross-mission turnaround has multiple mission IDs, no single mission number, and no single flight ID.
- Explicit rejection is saved immediately to pending review metadata, with actor, timestamp, evidence fingerprint and candidate snapshot; identical evidence cannot prefill again, even after re-extraction. No OCR field or approval state is changed.
- Acceptance and alternative-candidate correction are recorded only at approval. These decisions are not independent ground truth.
- Evidence edits invalidate the displayed proposal and server rejects stale candidate tokens; approval without a suggestion remains available.
- Conflicts, payment-only slips, supporting estimates, statements, already-approved documents, and active reprocessing cannot independently receive assignment.
- Archive grouping uses a real leg ID for explicit leg links, mission identity for mission links and the pair of leg IDs for turnarounds. The archive never rewrites OCR.
- No database migration or historical data rewrite. Decision provenance lives in existing private review metadata.

## Founder acceptance
1. Open a pending HQ invoice with an operational candidate; verify the purple registry-derived context is separate from extracted fields.
2. Close and reopen without accepting/approving; confirm the document is still pending and no assignment saved.
3. Compare the candidate against the actual source and Skylegs. If it agrees, accept it, verify the rest of the document and explicitly approve. The archive should group by the confirmed operational scope.
4. For a different test/pilot document with multiple candidates, choose Correct and select an alternate; confirm only when independently satisfied. If none matches, reject and manually correct source evidence. Rejection survives reopening.
5. On another pending document, edit a matching input; confirm the suggestion disappears and ordinary approval remains available.
6. Confirm payment slips have no independent assignment and historical approved records remain unchanged.

Manual assignment to an unlisted registry leg is not offered in this version. That is intentionally not an automatic fallback: choose only a server-generated candidate or leave the context unassigned for manual review.

## v0.3.1 — Assisted fields

The regular Jar and Lid show registry-derived aircraft, flight and service-airport values when those source fields are missing and the candidate is eligible. A strong unique proposal can preview these values; a weaker or alternate candidate needs explicit confirmation. Purple tiles and the registry-labelled editor distinguish them from source verification. Clearing or rejecting removes the overlay; editing matching evidence drops the proposal. Editing a registry field as source data first clears the operational choice.

The overlay never changes OCR, normalization, or the submitted document draft. Approval sends the original reviewed values and the existing explicit decision token separately; the server recomputes context and commits it atomically. Approved preview, archive grouping and CSV/JSON reports consume confirmed context, labelled separately from the extracted fields. A multi-mission turnaround retains its mission list, leg identities and individual callsigns. No migration or backfill is required.

The import adapter checks explicit UTC OBT/IBT headers; matcher comparisons convert UTC to the station's configured local timezone. This is not a new inference about printed timestamps.
