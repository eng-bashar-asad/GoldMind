-- Claude Security scan (2026-12-07) fixes, round 2.

-- F12 / F13: a row may only point at a piece, gold lot or invoice of its own store
-- (SECURITY DEFINER triggers then write to that record).
create or replace function public.gm_same_store_refs() returns trigger
language plpgsql set search_path = public as $$
declare j jsonb := to_jsonb(new); bad boolean := false;
begin
  if current_user <> 'authenticated' then return new; end if;
  if tg_table_name = 'trader_movements' then
    bad := (new.piece_id is not null and not exists (select 1 from pieces p where p.id = new.piece_id and p.store_id = new.store_id))
        or (new.gold_stock_lot_id is not null and not exists (select 1 from gold_stock_lots l where l.id = new.gold_stock_lot_id and l.store_id = new.store_id));
  elsif j ? 'invoice_id' and j->>'invoice_id' is not null then
    bad := not exists (select 1 from invoices i where i.id = (j->>'invoice_id')::uuid and i.store_id = (j->>'store_id')::uuid);
  end if;
  if bad then raise exception 'السجل يشير إلى بيانات من متجر آخر' using errcode = '42501'; end if;
  return new;
end $$;
revoke execute on function public.gm_same_store_refs() from public, anon, authenticated;
drop trigger if exists aa_same_store_refs on public.trader_movements;
create trigger aa_same_store_refs before insert or update on public.trader_movements
  for each row execute function public.gm_same_store_refs();
drop trigger if exists aa_same_store_refs on public.cash_movements;
create trigger aa_same_store_refs before insert or update on public.cash_movements
  for each row execute function public.gm_same_store_refs();
drop trigger if exists aa_same_store_refs on public.customer_debts;
create trigger aa_same_store_refs before insert or update on public.customer_debts
  for each row execute function public.gm_same_store_refs();

-- F14: a locked month is locked for the daily cash box too; its changes are audited.
create or replace function public.gm_cash_log_guard() returns trigger
language plpgsql set search_path to 'public' as $function$
declare
  today date := (now() at time zone 'Asia/Dubai')::date;
  st uuid := coalesce(new.store_id, old.store_id);
  od date; nd date;
begin
  if current_user <> 'authenticated' or auth.uid() is null then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' then
    od := (old.created_at at time zone 'Asia/Dubai')::date;
    if tg_op = 'UPDATE' and (to_jsonb(new) - 'link_group') = (to_jsonb(old) - 'link_group') then return new; end if;
    if od < today and not public.has_permission('edit_past_cash', st) then
      raise exception 'ليس لديك صلاحية تعديل أو حذف حركات الأيام السابقة' using errcode = '42501';
    end if;
    if public.gm_fiscal_closed(st, od) then
      raise exception 'السنة المالية % مقفلة', extract(year from od)::int using errcode = '42501';
    end if;
    if public.gm_period_locked(st, od) then
      raise exception 'الفترة مقفلة — لا يمكن تعديل أو حذف حركات بتاريخ فيها. للتصحيح سجّل حركة عكسية بتاريخ اليوم.' using errcode = '42501';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if new.created_at is not distinct from old.created_at then return new; end if;
  end if;
  nd := (new.created_at at time zone 'Asia/Dubai')::date;
  if nd < today and not public.has_permission('backdate_entries', st) then
    raise exception 'ليس لديك صلاحية تسجيل حركة بتاريخ سابق' using errcode = '42501';
  end if;
  if nd > today then raise exception 'لا يمكن تسجيل حركة بتاريخ لاحق' using errcode = '22008'; end if;
  if public.gm_fiscal_closed(st, nd) then
    raise exception 'السنة المالية % مقفلة — لا يمكن التسجيل بتاريخ فيها', extract(year from nd)::int using errcode = '42501';
  end if;
  if public.gm_period_locked(st, nd) then
    raise exception 'الفترة مقفلة — لا يمكن التسجيل بتاريخ فيها' using errcode = '42501';
  end if;
  return new;
end $function$;
drop trigger if exists audit_row on public.daily_cash_log;
create trigger audit_row after insert or update on public.daily_cash_log for each row execute function public.log_audit_event();
drop trigger if exists audit_row_del on public.daily_cash_log;
create trigger audit_row_del after delete on public.daily_cash_log for each row execute function public.log_audit_event();

-- F20: audit rows of salaries / customers need the permission that guards those tables.
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated using (
  is_store_member(store_id) and has_permission('view_reports', store_id)
  and case table_name
        when 'payroll_payments' then has_permission('manage_payroll', store_id)
        when 'customers' then has_permission('view_customers', store_id)
        else true end);

-- F5: no platform-wide ceiling any caller can fill (per-IP and per-username limits stay).
create or replace function public.login_email_for(p_username text, p_password text) returns text
language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare v_ip text; v_user text := 'u:' || lower(trim(coalesce(p_username, ''))); v_email text; v_hash text;
begin
  if length(coalesce(p_password, '')) = 0 or length(v_user) < 5 then return null; end if;
  v_ip := split_part(coalesce((current_setting('request.headers', true)::json ->> 'x-forwarded-for'), 'unknown'), ',', 1);
  if (select count(*) from lookup_username_attempts where caller_ip = v_ip and attempted_at > now() - interval '60 seconds') >= 5
     or (select count(*) from lookup_username_attempts where caller_ip = v_user and attempted_at > now() - interval '5 minutes') >= 10 then
    raise exception 'RATE_LIMITED' using errcode = '42901';
  end if;
  insert into lookup_username_attempts (caller_ip) values (v_ip), (v_user);
  delete from lookup_username_attempts where attempted_at < now() - interval '10 minutes';
  select u.email::text, u.encrypted_password into v_email, v_hash
    from user_profiles up join auth.users u on u.id = up.id
   where lower(up.username) = lower(trim(p_username)) limit 1;
  if v_hash is null or v_hash = '' then
    perform crypt(p_password, '$2a$10$abcdefghijklmnopqrstuuJ7xJ0hX5d2h5e4lV0YbQyH3n7m1QW2e');
    return null;
  end if;
  if crypt(p_password, v_hash) = v_hash then return v_email; end if;
  return null;
end $function$;
