-- Trigger-only functions are not RPCs.
revoke all on function public.gm_period_guard() from public, anon, authenticated;
revoke all on function public.gm_gl_period_guard() from public, anon, authenticated;
revoke all on function public.gm_store_seed_gl() from public, anon, authenticated;
revoke all on function public.log_audit_event() from public, anon, authenticated;
