-- Accounting-gap plan, phases 1 + 2 (بشار 2026-12-05)
-- Phase 1: full audit trail (before/after values + reason) on every money/stock table.
--   Deleted rows stay readable in audit_log.old_data (hidden from all other screens).
-- Phase 2: monthly period locks. A locked period accepts no insert/edit/delete;
--   corrections go in as a reverse movement dated today.

-- ───────────── Phase 1: audit trail ─────────────
alter table public.audit_log
  add column if not exists table_name text,
  add column if not exists record_id  text,
  add column if not exists old_data   jsonb,
  add column if not exists new_data   jsonb,
  add column if not exists reason     text;

create index if not exists audit_log_record_idx on public.audit_log (table_name, record_id);
create index if not exists audit_log_deletes_idx on public.audit_log (store_id, created_at desc)
  where action_type like '%\_delete' escape '\';

-- Reason for the current change: set by a server function (gm.reason) or sent by the
-- app as header x-gm-reason (base64 of UTF-8, header values must be ASCII).
create or replace function public.gm_audit_reason()
returns text language plpgsql stable set search_path = public as $$
declare h text;
begin
  h := nullif(current_setting('gm.reason', true), '');
  if h is not null then return left(h, 500); end if;
  h := nullif(current_setting('request.headers', true), '')::json->>'x-gm-reason';
  if h is null then return null; end if;
  begin
    return left(convert_from(decode(h, 'base64'), 'UTF8'), 500);
  exception when others then
    return null;
  end;
end $$;

create or replace function public.log_audit_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  j_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  j jsonb := coalesce(j_new, j_old);
  store_id_val uuid;
  actor_staff_id uuid;
  action_label text := tg_table_name || '_' || lower(tg_op);
  verb text := case tg_op when 'INSERT' then 'إضافة ' when 'DELETE' then 'حذف ' else 'تعديل ' end;
  label text;
  description_val text;
  amount_txt text;
  d_old jsonb;
  d_new jsonb;
  k text;
begin
  -- An update that changes nothing is not worth a log row.
  if tg_op = 'UPDATE' and j_old = j_new then return new; end if;

  store_id_val := nullif(j->>'store_id', '')::uuid;
  if store_id_val is null and tg_table_name = 'invoice_items' then
    select i.store_id into store_id_val from public.invoices i where i.id = (j->>'invoice_id')::uuid;
  end if;
  if store_id_val is null then return coalesce(new, old); end if;  -- parent already gone (cascade)

  select id into actor_staff_id from public.staff
   where user_id = auth.uid() and store_id = store_id_val limit 1;

  if tg_table_name = 'invoices' then
    label := case j->>'type'
      when 'sale' then 'فاتورة بيع' when 'sell' then 'فاتورة بيع'
      when 'buyRetail' then 'فاتورة شراء من عميل' when 'buyTrader' then 'فاتورة شراء من تاجر'
      when 'traderPay' then 'سند دفع لتاجر' when 'return' then 'فاتورة مرتجع'
      else 'فاتورة' end;
    description_val := verb || label || ' رقم ' || coalesce(j->>'invoice_number', '')
      || case when tg_op <> 'DELETE' then ' بقيمة ' || coalesce(j->>'total_amount', '0') else '' end;
  elsif tg_table_name = 'pieces' then
    description_val := verb || 'قطعة بباركود ' || coalesce(j->>'barcode', 'بدون باركود');
  elsif tg_table_name = 'customers' then
    description_val := verb || 'عميل: ' || coalesce(j->>'name', '');
  elsif tg_table_name = 'traders' then
    description_val := verb || 'تاجر: ' || coalesce(j->>'name', '');
  else
    label := case tg_table_name
      when 'cash_movements' then 'حركة صندوق'
      when 'trader_movements' then 'حركة تاجر'
      when 'stock_vouchers' then 'سند بضاعة'
      when 'stock_voucher_lines' then 'سطر سند بضاعة'
      when 'expense_entries' then 'مصروف'
      when 'customer_deposits' then 'عربون'
      when 'customer_debts' then 'حركة دين عميل'
      when 'gold_loss_log' then 'خياس ذهب'
      when 'payroll_payments' then 'دفعة راتب'
      when 'invoice_items' then 'سطر فاتورة'
      when 'gold_stock_lots' then 'دفعة ذهب'
      when 'invoice_credit_notes' then 'إشعار دائن'
      when 'period_locks' then 'إقفال فترة'
      else tg_table_name end;
    amount_txt := coalesce(j->>'amount', j->>'cash_amount', j->>'net_amount', j->>'total_amount', j->>'value');
    description_val := verb || label
      || coalesce(' ' || nullif(j->>'voucher_no', ''), ' ' || nullif(j->>'voucher_number', ''), ' ' || nullif(j->>'deposit_number', ''), '')
      || coalesce(' — ' || nullif(j->>'barcode', ''), '')
      || coalesce(' بقيمة ' || amount_txt, '')
      || coalesce(' وزن ' || nullif(j->>'weight_grams', ''), '')
      || case when tg_table_name = 'period_locks' then ' حتى ' || coalesce(j->>'locked_until', '—') else '' end;
  end if;

  if tg_op = 'UPDATE' then
    -- keep only the fields that changed
    d_old := '{}'::jsonb; d_new := '{}'::jsonb;
    for k in select jsonb_object_keys(j_new) loop
      if j_new->k is distinct from j_old->k then
        d_old := d_old || jsonb_build_object(k, j_old->k);
        d_new := d_new || jsonb_build_object(k, j_new->k);
      end if;
    end loop;
  elsif tg_op = 'DELETE' then
    d_old := j_old;
    if tg_table_name = 'invoices' then  -- runs BEFORE delete: keep the lines that cascade away
      d_old := d_old || jsonb_build_object('_items',
        (select jsonb_agg(to_jsonb(ii)) from public.invoice_items ii where ii.invoice_id = old.id));
    elsif tg_table_name = 'stock_vouchers' then
      d_old := d_old || jsonb_build_object('_lines',
        (select jsonb_agg(to_jsonb(l)) from public.stock_voucher_lines l where l.voucher_id = old.id));
    end if;
  end if;

  begin
    insert into public.audit_log (store_id, staff_id, action_type, description,
                                  table_name, record_id, old_data, new_data, reason)
    values (store_id_val, actor_staff_id, action_label, description_val,
            tg_table_name, j->>'id', d_old, d_new, public.gm_audit_reason());
  exception when foreign_key_violation then
    null;  -- the store itself is being deleted in this transaction
  end;

  return coalesce(new, old);
end $$;

-- Re-attach: AFTER for insert/update, BEFORE for delete on parents whose lines cascade.
drop trigger if exists audit_invoices on public.invoices;
drop trigger if exists audit_pieces on public.pieces;
drop trigger if exists audit_customers on public.customers;
drop trigger if exists audit_cash_movements on public.cash_movements;

do $$
declare t text;
begin
  foreach t in array array['invoices','pieces','customers','traders','cash_movements','trader_movements',
    'stock_vouchers','stock_voucher_lines','expense_entries','customer_deposits','customer_debts',
    'gold_loss_log','payroll_payments','invoice_items','gold_stock_lots','invoice_credit_notes'] loop
    execute format('drop trigger if exists audit_row on public.%I', t);
    execute format('drop trigger if exists audit_row_del on public.%I', t);
    execute format('create trigger audit_row after insert or update on public.%I
                    for each row execute function public.log_audit_event()', t);
    if t in ('invoices', 'stock_vouchers') then
      execute format('create trigger audit_row_del before delete on public.%I
                      for each row execute function public.log_audit_event()', t);
    else
      execute format('create trigger audit_row_del after delete on public.%I
                      for each row execute function public.log_audit_event()', t);
    end if;
  end loop;
end $$;

-- ───────────── Phase 2: period locks ─────────────
create table if not exists public.period_locks (
  store_id     uuid primary key references public.stores(id) on delete cascade,
  locked_until date not null,
  locked_by    uuid references public.staff(id) on delete set null,
  locked_at    timestamptz not null default now(),
  note         text
);
alter table public.period_locks enable row level security;
alter table public.period_locks force row level security;
drop policy if exists period_locks_select on public.period_locks;
create policy period_locks_select on public.period_locks
  for select to authenticated using (public.is_store_member(store_id));
create index if not exists period_locks_locked_by_idx on public.period_locks (locked_by);
-- writes only through gm_lock_period / gm_unlock_period

drop trigger if exists audit_row on public.period_locks;
drop trigger if exists audit_row_del on public.period_locks;
create trigger audit_row after insert or update on public.period_locks
  for each row execute function public.log_audit_event();
create trigger audit_row_del after delete on public.period_locks
  for each row execute function public.log_audit_event();

create or replace function public.gm_period_locked(p_store uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select p_day is not null and (
    exists (select 1 from public.period_locks where store_id = p_store and locked_until >= p_day)
    or public.gm_fiscal_closed(p_store, p_day));
$$;

-- Blocks any change dated inside a locked period. Fields that may still change on old
-- rows (debt payments settling old invoices, e-invoice status, audit flag) are allowed.
create or replace function public.gm_period_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  j_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  sid uuid;
  d_old date;
  d_new date;
  date_key text := case tg_table_name when 'gold_loss_log' then 'happened_at' else 'created_at' end;
  allowed text[] := case tg_table_name
    when 'invoices' then array['amount_paid','status','einvoice_xml','einvoice_uuid','einvoice_status',
                               'audited_at','audited_by','attachment_url','bulk_photos']
    when 'customer_debts' then array['status']
    when 'customer_deposits' then array['status','refunded_at']
    when 'invoice_items' then array['item_photo_url']
    else array[]::text[] end;
  k text;
  only_free boolean := true;
  lock_until date;
begin
  if auth.uid() is null then return coalesce(new, old); end if;  -- server jobs / migrations

  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(j_new) loop
      if j_new->k is distinct from j_old->k and (not (k = any(allowed))
          -- cancelling (or un-cancelling) an old invoice changes that period's sales
          or (k = 'status' and 'cancelled' in (j_new->>k, j_old->>k))) then
        only_free := false; exit;
      end if;
    end loop;
    if only_free then return new; end if;
  end if;

  if tg_table_name = 'invoice_items' then
    select i.store_id, (i.created_at at time zone 'Asia/Dubai')::date into sid, d_old
      from public.invoices i where i.id = (coalesce(j_new, j_old)->>'invoice_id')::uuid;
    d_new := d_old;
  else
    sid := (coalesce(j_new, j_old)->>'store_id')::uuid;
    d_old := (coalesce(j_old->>date_key, j_old->>'created_at')::timestamptz at time zone 'Asia/Dubai')::date;
    -- a new row without a date yet gets now(); trg_op_date has already set backdated ones
    d_new := (coalesce(j_new->>date_key, j_new->>'created_at', now()::text)::timestamptz at time zone 'Asia/Dubai')::date;
  end if;
  if sid is null then return coalesce(new, old); end if;

  if (tg_op <> 'INSERT' and public.gm_period_locked(sid, d_old))
     or (tg_op <> 'DELETE' and public.gm_period_locked(sid, d_new)) then
    select locked_until into lock_until from public.period_locks where store_id = sid;
    raise exception 'الفترة مقفلة% — لا يمكن إضافة أو تعديل أو حذف حركات بتاريخ فيها. للتصحيح سجّل حركة عكسية بتاريخ اليوم.',
      coalesce(' حتى ' || to_char(lock_until, 'YYYY-MM-DD'), '') using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

-- "zz_" so it runs after trg_op_date has set a backdated created_at.
do $$
declare t text;
begin
  foreach t in array array['invoices','invoice_items','cash_movements','customer_debts','customer_deposits',
    'trader_movements','expense_entries','stock_vouchers','stock_voucher_lines','gold_loss_log',
    'payroll_payments','inventory_gifts'] loop
    execute format('drop trigger if exists zz_period_guard on public.%I', t);
    execute format('create trigger zz_period_guard before insert or update or delete on public.%I
                    for each row execute function public.gm_period_guard()', t);
  end loop;
end $$;

-- Lock up to the end of a finished month. Owner or staff with 'close_period'.
create or replace function public.gm_lock_period(p_store uuid, p_until date, p_note text default null)
returns date language plpgsql security definer set search_path = public as $$
declare
  cur date;
  this_month date := date_trunc('month', (now() at time zone 'Asia/Dubai'))::date;
begin
  if not public.has_permission('close_period', p_store) then
    raise exception 'ليس لديك صلاحية إقفال الفترات' using errcode = '42501';
  end if;
  if p_until is null or p_until <> (date_trunc('month', p_until) + interval '1 month - 1 day')::date then
    raise exception 'الإقفال يكون حتى آخر يوم في الشهر';
  end if;
  if p_until >= this_month then
    raise exception 'لا يمكن إقفال الشهر الحالي قبل انتهائه';
  end if;
  select locked_until into cur from public.period_locks where store_id = p_store;
  if cur is not null and p_until <= cur then
    raise exception 'هذه الفترة مقفلة مسبقاً حتى %', cur;
  end if;
  perform set_config('gm.reason', coalesce(nullif(p_note, ''), 'إقفال شهر'), true);
  insert into public.period_locks (store_id, locked_until, locked_by, locked_at, note)
  values (p_store, p_until,
          (select id from public.staff where user_id = auth.uid() and store_id = p_store limit 1),
          now(), p_note)
  on conflict (store_id) do update
    set locked_until = excluded.locked_until, locked_by = excluded.locked_by,
        locked_at = excluded.locked_at, note = excluded.note;
  return p_until;
end $$;

-- Reopen: owner only, reason required. p_until = new end of the locked period (null = no lock).
create or replace function public.gm_unlock_period(p_store uuid, p_until date, p_reason text)
returns date language plpgsql security definer set search_path = public as $$
declare cur date;
begin
  if not public.gm_is_store_owner(p_store) then
    raise exception 'فتح فترة مقفلة للمالك فقط' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'اكتب سبب فتح الفترة';
  end if;
  select locked_until into cur from public.period_locks where store_id = p_store;
  if cur is null or (p_until is not null and p_until >= cur) then
    raise exception 'لا توجد فترة مقفلة لفتحها';
  end if;
  if p_until is not null and p_until <> (date_trunc('month', p_until) + interval '1 month - 1 day')::date then
    raise exception 'الإقفال يكون حتى آخر يوم في الشهر';
  end if;
  perform set_config('gm.reason', p_reason, true);
  if p_until is null then
    delete from public.period_locks where store_id = p_store;
  else
    update public.period_locks set locked_until = p_until, locked_at = now(),
      locked_by = (select id from public.staff where user_id = auth.uid() and store_id = p_store limit 1),
      note = p_reason
    where store_id = p_store;
  end if;
  return p_until;
end $$;

revoke all on function public.gm_lock_period(uuid, date, text) from public, anon;
revoke all on function public.gm_unlock_period(uuid, date, text) from public, anon;
revoke all on function public.gm_period_locked(uuid, date) from public, anon;
grant execute on function public.gm_lock_period(uuid, date, text) to authenticated;
grant execute on function public.gm_unlock_period(uuid, date, text) to authenticated;
grant execute on function public.gm_period_locked(uuid, date) to authenticated;
