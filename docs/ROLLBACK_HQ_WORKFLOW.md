# Rollback and rollout runbook
## Recovery references
- Original main / PWA: rollback/pre-hq-workflow-2026-12-08, ead10af08c4e6cac89fe667b724b811c1f0f5438.
- Exact deployed Vision v81: rollback/deployed-vision-v81, febafe8cb5f59bf1cc693d6728bbf382df66c3ed. Original verify_jwt=true.
- The deployed version had not yet received the ASCII airport-name patch on main, so these two backups are intentionally separate.
## Fast rollback
Use an authorized SQL console: `update public.billy_intake_rollout set mode='off' where id=1;`
Reload the PWA. Legacy upload/review returns, and intake processing pauses. Do not delete the intake table, pending jobs or private archive; in-flight requests may still finish. Existing attachment cron stays active. Restore owners mode to resume outstanding intake work after fixing the issue.
If code rollback is necessary, revert the HQ merge on main (preserving history), deploy its previous web tree and redeploy the exact v81 backend snapshot with JWT verification unchanged. Keep additive DB objects and retained source files; do not automatically reverse data changes.
## Initial test
Use owners mode only. Owner on phone: QuickScan one JPEG, wait for confirmed receipt, then close PWA. Owner on desktop: open Uploaded Documents / Pending Documents, wait for ready, inspect source and Field Jar, approve, verify original archive. Confirm intake becomes done and original uploader/approver IDs are retained. Try interrupted upload retry, single-page PDF, multi-page PDF, and nested image. Verify separate-account permissions before enabling all.
## Known limits
Automatic native PDF and confident normalized JPEG/PNG overlay paths are implemented, but actual Edge decoder/billing/timeout behavior must be tested. Uncertain layout, PDF overlays, EXIF-oriented and unsupported image formats require HQ attention. For ambiguous layouts, original remains staged; there is not yet a full manual split editor for every layout. Financial allocations/vendor-organization cross-account RPC permissions require additional verification before all-account rollout. No December documents have been reset or imported.
