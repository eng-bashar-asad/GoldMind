-- Security scan fixes, round 3 (scan of 2026-12-12)

-- F2: a stranger could keep a chosen person locked out of username sign-in by sending wrong passwords for
-- that username. Now the right password always gets through; only wrong ones count against the username,
-- and once there are many they slow further tries down instead of blocking the real owner.
create or replace function public.login_email_for(p_username text, p_password text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare v_ip text; v_user text := 'u:' || lower(trim(coalesce(p_username, ''))); v_email text; v_hash text;
begin
  if length(coalesce(p_password, '')) = 0 or length(v_user) < 5 then return null; end if;
  v_ip := split_part(coalesce((current_setting('request.headers', true)::json ->> 'x-forwarded-for'), 'unknown'), ',', 1);
  if (select count(*) from lookup_username_attempts where caller_ip = v_ip and attempted_at > now() - interval '60 seconds') >= 5 then
    raise exception 'RATE_LIMITED' using errcode = '42901';
  end if;
  insert into lookup_username_attempts (caller_ip) values (v_ip);
  delete from lookup_username_attempts where attempted_at < now() - interval '10 minutes';
  -- many wrong passwords for this username lately: answer slowly (guessing gets slow, the owner still gets in)
  if (select count(*) from lookup_username_attempts where caller_ip = v_user and attempted_at > now() - interval '5 minutes') >= 10 then
    perform pg_sleep(2);
  end if;
  select u.email::text, u.encrypted_password into v_email, v_hash
    from user_profiles up join auth.users u on u.id = up.id
   where lower(up.username) = lower(trim(p_username)) limit 1;
  if v_hash is null or v_hash = '' then
    perform crypt(p_password, '$2a$10$abcdefghijklmnopqrstuuJ7xJ0hX5d2h5e4lV0YbQyH3n7m1QW2e');
    insert into lookup_username_attempts (caller_ip) values (v_user);
    return null;
  end if;
  if crypt(p_password, v_hash) = v_hash then return v_email; end if;
  insert into lookup_username_attempts (caller_ip) values (v_user);
  return null;
end $function$;

-- F3 + F8: the operation date.
--  * a direct write may no longer put a past date in created_at without backdate_entries (only the
--    x-gm-op-date header was checked), nor a future one;
--  * a date sent in the header may not fall in a month the owner locked (it was checked against closed years
--    only, and on the daily cash box the lock check ran before the date was set).
create or replace function public.gm_op_date_stamp()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare d date := public.gm_op_date(); today date := (now() at time zone 'Asia/Dubai')::date; nd date;
begin
  new.entered_at := now();
  if d is not null then
    if auth.uid() is not null and not public.has_permission('backdate_entries', new.store_id) then
      raise exception 'ليس لديك صلاحية تسجيل عملية بتاريخ سابق' using errcode = '42501';
    end if;
    if public.gm_fiscal_closed(new.store_id, d) then
      raise exception 'السنة المالية % مقفلة — لا يمكن التسجيل بتاريخ فيها', extract(year from d)::int using errcode = '42501';
    end if;
    if public.gm_period_locked(new.store_id, d) then
      raise exception 'الفترة مقفلة — لا يمكن التسجيل بتاريخ فيها' using errcode = '42501';
    end if;
    new.created_at := (d + (now() at time zone 'Asia/Dubai')::time) at time zone 'Asia/Dubai';
  elsif current_user = 'authenticated' and auth.uid() is not null and new.created_at is not null then
    nd := (new.created_at at time zone 'Asia/Dubai')::date;
    if nd > today then
      raise exception 'لا يمكن تسجيل عملية بتاريخ لاحق' using errcode = '22008';
    end if;
    if nd < today and not public.has_permission('backdate_entries', new.store_id) then
      raise exception 'ليس لديك صلاحية تسجيل عملية بتاريخ سابق' using errcode = '42501';
    end if;
  end if;
  return new;
end $function$;

-- the same rule when an existing row's date is changed directly (no trigger covered updates)
create or replace function public.gm_op_date_change_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare today date := (now() at time zone 'Asia/Dubai')::date; nd date;
begin
  if current_user <> 'authenticated' or auth.uid() is null then return new; end if;
  if new.created_at is not distinct from old.created_at then return new; end if;
  nd := (new.created_at at time zone 'Asia/Dubai')::date;
  if nd > today then
    raise exception 'لا يمكن تسجيل عملية بتاريخ لاحق' using errcode = '22008';
  end if;
  if not public.has_permission('backdate_entries', new.store_id) then
    raise exception 'ليس لديك صلاحية تغيير تاريخ عملية' using errcode = '42501';
  end if;
  return new;
end $function$;

drop trigger if exists trg_op_date_change on public.cash_movements;
create trigger trg_op_date_change before update of created_at on public.cash_movements for each row execute function public.gm_op_date_change_guard();
drop trigger if exists trg_op_date_change on public.customer_debts;
create trigger trg_op_date_change before update of created_at on public.customer_debts for each row execute function public.gm_op_date_change_guard();
drop trigger if exists trg_op_date_change on public.trader_movements;
create trigger trg_op_date_change before update of created_at on public.trader_movements for each row execute function public.gm_op_date_change_guard();
drop trigger if exists trg_op_date_change on public.piece_movements;
create trigger trg_op_date_change before update of created_at on public.piece_movements for each row execute function public.gm_op_date_change_guard();

-- F4: the username → login-email lookup is not used by the app any more; signed-in users lose it too
-- (anonymous callers lost it in round 1).
revoke execute on function public.lookup_email_by_username(text) from authenticated;

-- F7: support tickets need the contact_support permission (owners have every permission), and a ticket is
-- always filed in the caller's own name.
drop policy if exists "store staff can view own support requests" on public.support_requests;
drop policy if exists "store staff can create support requests" on public.support_requests;
create policy "store staff can view own support requests" on public.support_requests
  for select using (public.has_permission('contact_support', store_id));
create policy "store staff can create support requests" on public.support_requests
  for insert with check (
    public.has_permission('contact_support', store_id)
    and (created_by is null or created_by in (
      select s.id from public.staff s where s.user_id = auth.uid() and s.store_id = support_requests.store_id))
  );
