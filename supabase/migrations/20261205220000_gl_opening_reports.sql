-- Accounting plan phase 3 — opening entry, trial balance (بشار 2026-12-05)

-- A purchase paid «by deposit» leaves the customer a deposit, not a debt we owe.
do $$
declare src text; before text;
begin
  src := pg_get_functiondef('public.gm_gl_build_invoice(uuid)'::regprocedure);
  before := src;
  src := replace(src,
    $a$  else pkey := 'customers'; ptype := 'customer'; pid := i.customer_id; end if;$a$,
    $a$  else pkey := 'customers'; ptype := 'customer'; pid := i.customer_id; end if;
  -- a purchase paid «by deposit» is a deposit the customer now holds with us
  if i.type in ('buyRetail', 'buyTrader') and i.payment_method = 'deposit' then pkey := 'customer_deposits'; ptype := null; pid := null; end if;$a$);
  if src = before then raise exception 'gm_gl_build_invoice: anchor not found'; end if;
  execute src;
end $$;

alter table public.stores add column if not exists gl_opening_done boolean not null default false;

-- Opening entry on the books' first day. Money balances come from the movement history up to
-- that day; stock is taken as it stands when this runs (the nightly job runs it at 00:05 on
-- the first day). Gold held is valued at the 24k price of that day into «مركز الذهب»;
-- the money left over is the opening equity.
create or replace function public.gm_gl_build_opening(p_store uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  start_d date; cutoff timestamptz; e uuid; r record; price24 numeric; gold_total numeric; n int;
begin
  select gl_start_date into start_d from public.stores where id = p_store;
  if start_d is null then return 0; end if;
  cutoff := (start_d::timestamp at time zone 'Asia/Dubai');
  delete from public.gl_entries where source_table = 'opening' and source_id = p_store;
  insert into public.gl_entries (store_id, entry_date, source_table, source_id, memo)
  values (p_store, start_d, 'opening', p_store, 'القيد الافتتاحي') returning id into e;

  -- cash and bank
  for r in select box, sum(case when direction = 'in' then amount else -amount end) v
             from public.cash_movements where store_id = p_store and created_at < cutoff group by box loop
    perform public.gm_gl_add(e, p_store, public.gm_gl_cash_key(r.box), r.v, 0, null, null, 'رصيد افتتاحي');
  end loop;
  -- customers (as the program's debt ledger)
  for r in select customer_id,
                  sum(case when movement_type = 'debt_increase' then 1 else -1 end * coalesce(cash_amount, 0)) v,
                  sum(case when movement_type = 'debt_increase' then 1 else -1 end * coalesce(gold_grams_24k, 0)) g
             from public.customer_debts where store_id = p_store and created_at < cutoff group by customer_id loop
    perform public.gm_gl_add(e, p_store, 'customers', r.v, r.g, 'customer', r.customer_id, 'رصيد افتتاحي');
  end loop;
  -- traders (as ledger-ar.html)
  for r in select trader_id,
                  sum(case when movement_type = 'debt_decrease' then 1 else -1 end * coalesce(fab_fee_amount, 0)) v,
                  sum(case when movement_type = 'debt_decrease' then 1 else -1 end * coalesce(gold_24k_equivalent, 0)) g
             from public.trader_movements where store_id = p_store and created_at < cutoff group by trader_id loop
    perform public.gm_gl_add(e, p_store, 'traders', r.v, r.g, 'trader', r.trader_id, 'رصيد افتتاحي');
  end loop;
  -- stock: pieces (making + accent stones), gold by weight, diamonds
  perform public.gm_gl_add(e, p_store, 'inventory_pieces',
    (select coalesce(sum(case when purchase_cost is not null then 0
                              else coalesce(accounting_weight_grams, weight_grams, 0) * coalesce(cost_fabrication_per_gram, 0)
                                   + coalesce(accent_diamond_carat, 0) * coalesce(accent_diamond_price_per_carat, 0) end), 0)
       from public.pieces where store_id = p_store and status in ('available', 'reserved'))
    + (select coalesce(sum(weight_grams_remaining * coalesce(cost_fabrication_per_gram, 0)), 0)
         from public.gold_stock_lots where store_id = p_store and weight_grams_remaining > 0),
    (select coalesce(sum(coalesce(accounting_weight_grams, weight_grams, 0) * coalesce(karat, 0) / 24.0), 0)
       from public.pieces where store_id = p_store and status in ('available', 'reserved'))
    + (select coalesce(sum(weight_grams_remaining * coalesce(karat, 0) / 24.0), 0)
         from public.gold_stock_lots where store_id = p_store and weight_grams_remaining > 0),
    null, null, 'مخزون أول المدة');
  perform public.gm_gl_add(e, p_store, 'inventory_diamonds',
    (select coalesce(sum(coalesce(diamond_carat, 0) * coalesce(diamond_price_per_carat, 0) + coalesce(secondary_stones_cost, 0)), 0)
       from public.diamond_pieces where store_id = p_store and status = 'available'),
    (select coalesce(sum(case when has_gold then coalesce(gold_weight_grams, 0) * coalesce(gold_karat, 0) / 24.0 else 0 end), 0)
       from public.diamond_pieces where store_id = p_store and status = 'available'),
    null, null, 'ألماس أول المدة');
  -- pieces bought for a price carry that price as their gold value
  perform public.gm_gl_add(e, p_store, 'gold_position',
    (select coalesce(sum(purchase_cost), 0) from public.pieces where store_id = p_store and status in ('available', 'reserved') and purchase_cost is not null),
    0, null, null, 'قطع مشتراة بسعر');
  -- deposits customers still hold
  perform public.gm_gl_add(e, p_store, 'customer_deposits',
    -(select coalesce(sum(amount), 0) from public.customer_deposits where store_id = p_store and status = 'active' and created_at < cutoff),
    0, null, null, 'عربون أول المدة');
  -- net gold held, valued at the 24k price of the day
  select coalesce(sum(gold_24k), 0) into gold_total from public.gl_lines where entry_id = e;
  select price_per_gram into price24 from public.gold_prices where store_id = p_store and karat = 24;
  perform public.gm_gl_add(e, p_store, 'gold_position', gold_total * coalesce(price24, 0), -gold_total, null, null,
    'قيمة الذهب بسعر ' || coalesce(price24::text, '—') || ' للغرام عيار 24');
  -- what is left is the opening equity
  perform public.gm_gl_add(e, p_store, 'opening_balance',
    -(select coalesce(sum(debit - credit), 0) from public.gl_lines where entry_id = e), 0, null, null, 'حقوق الملكية الافتتاحية');
  select count(*) into n from public.gl_lines where entry_id = e;
  if n = 0 then delete from public.gl_entries where id = e; end if;
  update public.stores set gl_opening_done = true where id = p_store;
  return n;
end $$;
revoke all on function public.gm_gl_build_opening(uuid) from public, anon, authenticated;

-- Owner can rebuild it (e.g. after correcting an opening balance), unless that day is locked.
create or replace function public.gm_gl_rebuild_opening(p_store uuid)
returns int language plpgsql security definer set search_path = public as $$
declare start_d date;
begin
  if not public.gm_is_store_owner(p_store) then raise exception 'إعادة بناء القيد الافتتاحي للمالك فقط' using errcode = '42501'; end if;
  select gl_start_date into start_d from public.stores where id = p_store;
  if start_d > (now() at time zone 'Asia/Dubai')::date then raise exception 'الدفتر يبدأ في % — القيد الافتتاحي يُبنى في ذلك اليوم', start_d; end if;
  if public.gm_period_locked(p_store, start_d) then raise exception 'الفترة مقفلة — افتحها أولاً'; end if;
  return public.gm_gl_build_opening(p_store);
end $$;
revoke all on function public.gm_gl_rebuild_opening(uuid) from public, anon;
grant execute on function public.gm_gl_rebuild_opening(uuid) to authenticated;

-- Nightly: open the books of every company whose first day has come.
create or replace function public.gm_gl_open_due_books()
returns void language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  for s in select id from public.stores
            where not gl_opening_done and gl_start_date <= (now() at time zone 'Asia/Dubai')::date loop
    begin
      perform public.gm_gl_build_opening(s);
    exception when others then
      insert into public.gl_post_errors (store_id, source_table, source_id, message) values (s, 'opening', s, sqlerrm)
      on conflict (source_table, source_id) do update set message = excluded.message, created_at = now();
    end;
  end loop;
end $$;
revoke all on function public.gm_gl_open_due_books() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'gm_gl_open_due_books';
select cron.schedule('gm_gl_open_due_books', '5 20 * * *', 'select public.gm_gl_open_due_books()');  -- 00:05 Dubai

-- Trial balance for a period: opening (before p_from), movement, closing — money and 24k gold.
create or replace function public.gm_gl_trial_balance(p_store uuid, p_from date, p_to date)
returns table (account_id uuid, code text, name text, type text, parent_id uuid, system_key text,
               opening numeric, debit numeric, credit numeric, closing numeric,
               gold_opening numeric, gold_change numeric, gold_closing numeric)
language sql stable security invoker set search_path = public as $$
  select a.id, a.code, a.name, a.type, a.parent_id, a.system_key,
         coalesce(sum(l.debit - l.credit) filter (where e.entry_date < p_from), 0),
         coalesce(sum(l.debit) filter (where e.entry_date between p_from and p_to), 0),
         coalesce(sum(l.credit) filter (where e.entry_date between p_from and p_to), 0),
         coalesce(sum(l.debit - l.credit) filter (where e.entry_date <= p_to), 0),
         coalesce(sum(l.gold_24k) filter (where e.entry_date < p_from), 0),
         coalesce(sum(l.gold_24k) filter (where e.entry_date between p_from and p_to), 0),
         coalesce(sum(l.gold_24k) filter (where e.entry_date <= p_to), 0)
    from public.gl_accounts a
    left join public.gl_lines l on l.account_id = a.id
    left join public.gl_entries e on e.id = l.entry_id
   where a.store_id = p_store
   group by a.id
   order by a.code;
$$;
revoke all on function public.gm_gl_trial_balance(uuid, date, date) from public, anon;
grant execute on function public.gm_gl_trial_balance(uuid, date, date) to authenticated;
