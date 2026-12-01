-- «فحص الحسابات» warned «دفعة فاتورة نقدية غير ظاهرة بالصندوق اليومي» for a purchase saved with
-- «يخرج من الصندوق اليومي» unticked (PINV-2026-000054, بشار 2026-12-01). That cash is left out of the daily
-- box on purpose (invoices.skip_daily), so it is not a gap: the check now skips those invoices.
-- Patched in place, like 20261102160000; nothing else in the function changes.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.accounting_health_check'::regproc);
  if position('i.skip_daily' in d) > 0 then return; end if;
  n := replace(d,
    'where cm.store_id = sid and cm.box = ''main'' and cm.created_at >= ''2026-08-08''',
    'where cm.store_id = sid and cm.box = ''main'' and cm.created_at >= ''2026-08-08''
    and not coalesce(i.skip_daily, false) -- purchase kept out of the daily box on purpose');
  if n = d then raise exception 'accounting_health_check: daily_box_missing block not found — not patched'; end if;
  execute n;
end $$;

-- check: should be true
select position('i.skip_daily' in pg_get_functiondef('public.accounting_health_check'::regproc)) > 0 as patched;
