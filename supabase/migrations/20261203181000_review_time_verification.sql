-- Expand the existing private audit stream; no new client access.
alter table public.document_cross_check_audit drop constraint document_cross_check_audit_phase_check;
alter table public.document_cross_check_audit add constraint document_cross_check_audit_phase_check check (phase in ('extracted','approved','review_verification'));
