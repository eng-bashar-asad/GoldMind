-- Expenses paid in another currency from a cash voucher (سند صرف → مصروف) kept the currency only as text
-- in the description «… (1,600,000.00 SYP بسعر 15,400)»; fx_amount / fx_currency stayed empty, so the
-- expenses page offered to edit it in USD only — and saving would have turned the daily-box row into USD
-- (بشار 2026-11-30). Now:
--   1) cash_voucher stores fx_amount / fx_currency on the expense and a clean description, like record_expense
--   2) update_expense_fx keeps a card payment's «فيزا / تحويل بنكي» row label when editing
--   3) the 41 existing expenses (Syria) get their currency back from that text; the daily box already
--      holds the right SYP amount for every one of them (checked), nothing there changes.

create or replace function public.cash_voucher(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare sid uuid := (p->>'store_id')::uuid; kind text := p->>'kind'; party text := p->>'party';
  pid uuid := nullif(p->>'party_id', '')::uuid; amt numeric := round(coalesce(nullif(p->>'amount', '')::numeric, 0), 2);
  cur text := upper(coalesce(nullif(p->>'currency', ''), '')); rate numeric := nullif(p->>'fx_rate', '')::numeric;
  method text := coalesce(nullif(p->>'method', ''), 'cash'); daily boolean := coalesce((p->>'daily')::boolean, true);
  descr text := nullif(trim(p->>'notes'), ''); base_cur text; base_amt numeric; fx boolean; me uuid; cm uuid; c record; t record; cat record;
  fxnote text := ''; note text; mid uuid; eid uuid;
begin
  if kind not in ('in', 'out') then raise exception 'نوع السند غير معروف'; end if;
  if method not in ('cash', 'bank', 'card', 'none') or (method = 'none' and party = 'expense') then raise exception 'طريقة دفع غير معروفة'; end if;
  if amt <= 0 then raise exception 'المبلغ يجب أن يكون أكبر من صفر'; end if;
  if not is_store_member(sid) then raise exception 'ليس لديك صلاحية' using errcode = '42501'; end if;
  select coalesce(nullif(upper(currency), ''), 'AED') into base_cur from stores where id = sid;
  if cur = '' then cur := base_cur; end if;
  fx := cur <> base_cur;
  if fx then
    if rate is null or rate <= 0 then raise exception 'أدخل سعر صرف % مقابل %', cur, base_cur; end if;
    base_amt := round(amt / rate, 2);
    fxnote := ' (' || trim(to_char(amt, 'FM999,999,999,990.00')) || ' ' || cur || ' بسعر ' || trim(to_char(rate, 'FM999,999,990.####')) || ')';
  else
    base_amt := amt;
  end if;
  select id into me from staff where user_id = auth.uid() and store_id = sid limit 1;

  if party = 'customer' then
    select id, store_id, name into c from customers where id = pid and store_id in (select org_store_ids(sid));
    if c is null then raise exception 'اختر الزبون'; end if;
    if not (has_permission('edit_customers', sid) or has_permission('manage_daily_cashbox', sid)) then raise exception 'ليس لديك صلاحية سندات الزبائن' using errcode = '42501'; end if;
    note := coalesce(descr, case when kind = 'in' then 'دفعة من العميل' else 'صرف للعميل' end) || fxnote;
    if method <> 'none' then
      insert into cash_movements (store_id, box, direction, amount, description, created_by, fx_amount, fx_currency)
        values (sid, case when method in ('bank', 'card') then 'bank' else 'main' end, kind, base_amt,
                case when kind = 'in' then 'دفعة من العميل ' else 'صرف للعميل ' end || c.name
                  || case method when 'bank' then ' (تحويل/بطاقة)' when 'card' then ' (فيزا)' else '' end,
                me, case when fx then amt end, case when fx then cur end) returning id into cm;
      if daily then
        perform gm_cash_daily_rows(sid, kind, method, amt, cur, case when kind = 'in' then 'دفعة من عميل' else 'صرف لعميل' end, c.name || ' — ' || note, me, cm);
      end if;
    else
      note := note || ' (لا يدخل الصندوق اليومي)';
    end if;
    insert into customer_debts (store_id, customer_id, movement_type, cash_amount, gold_grams_24k, notes, source, created_by, cash_movement_id)
      values (sid, c.id, case when kind = 'in' then 'debt_decrease' else 'debt_increase' end, base_amt, 0, note,
              case when kind = 'in' then 'payment' else 'cash_out' end, me, cm);

  elsif party = 'trader' then
    select id, store_id, name into t from traders where id = pid and store_id in (select org_store_ids(sid));
    if t is null then raise exception 'اختر التاجر'; end if;
    if not has_permission('edit_traders', sid) then raise exception 'ليس لديك صلاحية تعديل حسابات التجار' using errcode = '42501'; end if;
    note := coalesce(descr, case when kind = 'out' then 'صرف كاش للتاجر' else 'قبض كاش من التاجر' end) || fxnote
            || case when method = 'none' then ' (لا يدخل الصندوق اليومي)' else '' end;
    insert into trader_movements (store_id, trader_id, movement_type, weight_grams, karat, gold_24k_equivalent, fab_fee_amount, source, notes, created_by)
      values (sid, t.id, case when kind = 'out' then 'debt_decrease' else 'debt_increase' end, 0, null, 0, base_amt,
              case when kind = 'out' then 'cash_out' else 'cash_in' end, note, me) returning id into mid;
    -- none (بشار 2026-11-18): settled outside the daily box/bank — only the trader's account changes
    if method <> 'none' then
      insert into cash_movements (store_id, box, direction, amount, description, created_by, trader_movement_id, fx_amount, fx_currency)
        values (sid, case when method in ('bank', 'card') then 'bank' else 'main' end, kind, base_amt,
                case when kind = 'out' then 'صرف كاش للتاجر ' else 'قبض كاش من التاجر ' end || t.name, me, mid,
                case when fx then amt end, case when fx then cur end) returning id into cm;
      if daily then
        perform gm_cash_daily_rows(sid, kind, method, amt, cur, case when kind = 'out' then 'صرف كاش لتاجر' else 'قبض كاش من تاجر' end, t.name || ' — ' || note, me, cm);
      end if;
    end if;

  elsif party = 'expense' then
    if kind <> 'out' then raise exception 'المصروف يكون سند صرف فقط'; end if;
    if not gm_can_expense(sid) then raise exception 'ليس لديك صلاحية تسجيل المصاريف' using errcode = '42501'; end if;
    select id, name into cat from expense_categories where id = nullif(p->>'category_id', '')::uuid and store_id = sid;
    if cat is null then raise exception 'اختر نوع المصروف'; end if;
    -- the paid currency lives in fx_amount / fx_currency (the expenses page edits it in that currency)
    insert into expense_entries (store_id, category_id, amount, description, created_by, fx_amount, fx_currency)
      values (sid, cat.id, base_amt, coalesce(descr, cat.name), me, case when fx then amt end, case when fx then cur end) returning id into eid;
    insert into cash_movements (store_id, box, direction, amount, description, created_by, fx_amount, fx_currency)
      values (sid, case when method in ('bank', 'card') then 'bank' else 'main' end, 'out', base_amt, 'مصروف ' || cat.name || coalesce(': ' || descr, '') || fxnote,
              me, case when fx then amt end, case when fx then cur end) returning id into cm;
    update expense_entries set cash_movement_id = cm where id = eid;
    if daily then
      perform gm_cash_daily_rows(sid, 'out', method, amt, cur, 'مصروف: ' || cat.name, coalesce(descr, '') || fxnote, me, cm);
    end if;
  else
    raise exception 'اختر الطرف: زبون أو تاجر أو مصروف';
  end if;
  return jsonb_build_object('ok', true, 'cash_movement_id', cm, 'base_amount', base_amt, 'base_currency', base_cur);
end $function$;

create or replace function public.update_expense_fx(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare e record; cat record; amt numeric := round(coalesce(nullif(p->>'amount', '')::numeric, 0), 2);
        descr text := nullif(trim(p->>'description'), ''); cur text := upper(coalesce(nullif(p->>'currency', ''), ''));
        rate numeric := nullif(p->>'fx_rate', '')::numeric; base_cur text; fx boolean; base_amt numeric; fxnote text := '';
begin
  select * into e from expense_entries where id = (p->>'id')::uuid;
  if e is null then raise exception 'المصروف غير موجود'; end if;
  if not gm_can_expense(e.store_id) or not is_store_member(e.store_id) then raise exception 'ليس لديك صلاحية تعديل المصاريف' using errcode = '42501'; end if;
  if exists (select 1 from inventory_gifts where expense_entry_id = e.id) then raise exception 'هذا مصروف هدية — عدّله بإرجاع الهدية إلى المخزن'; end if;
  select id, name into cat from expense_categories where id = (p->>'category_id')::uuid and store_id = e.store_id;
  if cat is null then raise exception 'اختر نوع المصروف'; end if;
  if amt <= 0 then raise exception 'المبلغ يجب أن يكون أكبر من صفر'; end if;
  select coalesce(nullif(upper(currency), ''), 'AED') into base_cur from stores where id = e.store_id;
  if cur = '' then cur := base_cur; end if;
  fx := cur <> base_cur;
  if fx then
    if rate is null or rate <= 0 then raise exception 'أدخل سعر صرف % مقابل %', cur, base_cur; end if;
    base_amt := round(amt / rate, 2);
    fxnote := ' (' || trim(to_char(amt, 'FM999,999,999,990.00')) || ' ' || cur || ' بسعر ' || trim(to_char(rate, 'FM999,999,990.####')) || ')';
  else base_amt := amt; end if;
  update expense_entries set category_id = cat.id, amount = base_amt, description = coalesce(descr, cat.name),
         fx_amount = case when fx then amt end, fx_currency = case when fx then cur end where id = e.id;
  if e.cash_movement_id is not null then
    update cash_movements set amount = base_amt, description = 'مصروف ' || cat.name || coalesce(': ' || descr, '') || fxnote,
           fx_amount = case when fx then amt end, fx_currency = case when fx then cur end where id = e.cash_movement_id;
    update daily_cash_log set amount = amt, currency = cur where cash_movement_id = e.cash_movement_id;
    -- a card payment has a second «فيزا / تحويل بنكي» row: it keeps its own label
    update daily_cash_log set operation_type = case when operation_type like '% — فيزا' then 'مصروف: ' || cat.name || ' — فيزا' else 'مصروف: ' || cat.name end,
           notes = coalesce(descr, '') || fxnote
     where cash_movement_id = e.cash_movement_id and direction = 'out';
  end if;
  return jsonb_build_object('ok', true);
end $function$;

-- 3) existing expenses: currency back from the description text, description cleaned
update expense_entries e
   set fx_amount = replace(x.m[1], ',', '')::numeric,
       fx_currency = x.m[2],
       description = coalesce(nullif(trim(regexp_replace(e.description, ' \([0-9,.]+ [A-Z]{3} بسعر [0-9,.]+\)$', '')), ''), e.description)
  from (select id, regexp_match(description, ' \(([0-9,.]+) ([A-Z]{3}) بسعر ([0-9,.]+)\)$') m from expense_entries where fx_currency is null) x
 where x.id = e.id and x.m is not null;

-- check: expenses still carrying the currency only as text (should be 0)
select count(*) as left_without_currency from expense_entries
 where fx_currency is null and description ~ ' \([0-9,.]+ [A-Z]{3} بسعر [0-9,.]+\)$';
