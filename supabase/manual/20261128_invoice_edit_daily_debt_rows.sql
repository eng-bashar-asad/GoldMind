-- Daily cash box: editing a sale's debt edits the same rows (بشار 2026-11-28).
-- A sale left partly on debt writes a pair into daily_cash_log (+X «بالدين» / −X «دين على»). Editing the
-- invoice (e.g. paying it all in cash) changed the cash row but left the pair and the «تحصيل جزئي» note,
-- so INV-2026-000160 showed +10,000, +5,000 بالدين, −5,000 باقي على.
-- From now on an edit's debt change (customer_debts row with source 'invoice_edit') resizes that pair;
-- no debt left → the pair goes and the sale row reads as a normal sale. Later payments on the debt
-- (source 'payment'/'allocation') do not touch the sale day: they are their own movements.
-- Run the whole file once in the SQL editor.

create or replace function public.gm_invoice_edit_debt_to_daily()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare inv record; g text; amt numeric; pair_in uuid; pair_out uuid; cur_amt numeric; cur text; me uuid;
begin
  if new.source is distinct from 'invoice_edit' or new.invoice_id is null or coalesce(new.cash_amount, 0) <= 0 then return new; end if;
  select i.id, i.store_id, i.invoice_number, i.type, i.pay_currency, i.pay_fx_rate, coalesce(c.name, '') cname into inv
    from invoices i left join customers c on c.id = i.customer_id where i.id = new.invoice_id;
  if inv.id is null or inv.type <> 'sale' then return new; end if;
  g := 'debt_' || substr(replace(inv.id::text, '-', ''), 1, 12);
  amt := case when inv.pay_currency is not null and inv.pay_fx_rate > 0 then round(new.cash_amount * inv.pay_fx_rate, 2) else new.cash_amount end;
  select id, amount into pair_in, cur_amt from daily_cash_log where store_id = inv.store_id and link_group = g and direction = 'in' order by created_at limit 1;
  select id into pair_out from daily_cash_log where store_id = inv.store_id and link_group = g and direction = 'out' order by created_at limit 1;

  if pair_in is not null then
    cur_amt := round(cur_amt + case when new.movement_type = 'debt_increase' then amt else -amt end, 2);
    if cur_amt <= 0.009 then
      delete from daily_cash_log where store_id = inv.store_id and link_group = g;
    else
      update daily_cash_log set amount = cur_amt where id in (pair_in, pair_out);
    end if;
  elsif new.movement_type = 'debt_increase' then
    -- a cash sale edited onto debt: the same pair a new sale on debt gets
    select coalesce(nullif(upper(currency), ''), 'AED') into cur from stores where id = inv.store_id;
    if inv.pay_currency is not null and inv.pay_fx_rate > 0 then cur := upper(inv.pay_currency); end if;
    select id into me from staff where user_id = auth.uid() and store_id = inv.store_id limit 1;
    insert into daily_cash_log (store_id, operation_type, direction, amount, currency, notes, created_by, link_group)
    values (inv.store_id, 'مبيعات لـ ' || inv.cname, 'in', amt, cur, inv.invoice_number || ' — بالدين', me, g),
           (inv.store_id, 'دين على ' || inv.cname, 'out', amt, cur, inv.invoice_number, me, g);
    cur_amt := amt;
  end if;

  -- no debt left: the sale row is a plain sale again (it said «تحصيل جزئي … (X نقداً)»)
  if coalesce(cur_amt, 0) <= 0.009 then
    update daily_cash_log set notes = inv.invoice_number
     where store_id = inv.store_id and notes like 'تحصيل جزئي %'
       and cash_movement_id in (select id from cash_movements where invoice_id = inv.id);
  end if;
  return new;
end $function$;

drop trigger if exists trg_invoice_edit_debt_to_daily on public.customer_debts;
create trigger trg_invoice_edit_debt_to_daily after insert on public.customer_debts
  for each row execute function public.gm_invoice_edit_debt_to_daily();

-- INV-2026-000160 (مريم سبيني, 28/11): now paid all in cash — remove its debt pair, plain sale note
delete from daily_cash_log where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and link_group = 'debt_d60069a30149';
update daily_cash_log set notes = 'INV-2026-000160'
 where id = 'f23f9de6-6b39-4de9-914c-94dab5fda925' and notes like 'تحصيل جزئي %';

select operation_type, direction, amount, notes from daily_cash_log
 where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and (notes like 'INV-2026-000160%' or link_group = 'debt_d60069a30149');
