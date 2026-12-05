-- Accounting plan phase 3 — automatic posting (بشار 2026-12-05)
--
-- Two units on every line: money (debit/credit) and gold (gold_24k, grams of 24k).
-- The profit the books show is the program's own profit (gm-profit.js / financial report):
--   sale line   : revenue − VAT − gold value (acc. weight × price saved at sale) − making cost − diamonds
--   scrap bought: weight × shop price at purchase − amount paid
--   goods to a trader: making profit + gold difference × 24k price on the voucher day
--   ± discounts, − expenses, − gold loss, ± scrap sale
-- Gold itself is carried in weight. «مركز الذهب» (gold_position) balances the gold column of
-- every entry and holds the money value of gold bought and sold.
--
-- Each source document gets one entry (source_table, source_id), rebuilt from scratch whenever
-- the document or a row linked to it changes, and removed when it is deleted or cancelled.
-- Only documents dated on/after stores.gl_start_date are posted.
-- A posting problem never blocks the sale/voucher itself: it is written to gl_post_errors.

-- ───── accounts added to the template ─────
create or replace function public.gm_seed_gl_accounts(p_store uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record; parent uuid;
begin
  for r in select * from (values
    ('1','الأصول','asset','grp_assets',null),
    ('1100','الصندوق النقدي','asset','cash_main','1'),
    ('1110','البنك والفيزا والتحويلات','asset','bank','1'),
    ('1200','ذمم الزبائن','asset','customers','1'),
    ('1210','حسابات التجار','asset','traders','1'),
    ('1300','مخزون الذهب (قطع وكسر وذهب بالوزن)','asset','inventory_pieces','1'),
    ('1310','مخزون الذهب بالوزن وصناديق الكسر','asset','inventory_scrap','1'),
    ('1320','مخزون الألماس','asset','inventory_diamonds','1'),
    ('1330','وسيط التعديل والأطراف','asset','modification_wip','1'),
    ('1340','مركز الذهب','asset','gold_position','1'),
    ('1400','ضريبة القيمة المضافة — مدخلات','asset','vat_in','1'),
    ('1900','حساب وسيط — حركات بحاجة لتصنيف','asset','suspense','1'),
    ('2','الخصوم','liability','grp_liabilities',null),
    ('2100','عربون الزبائن','liability','customer_deposits','2'),
    ('2200','ضريبة القيمة المضافة — مخرجات','liability','vat_out','2'),
    ('3','حقوق الملكية','equity','grp_equity',null),
    ('3100','رأس المال','equity','capital','3'),
    ('3200','الأرصدة الافتتاحية','equity','opening_balance','3'),
    ('3300','مسحوبات المالك','equity','drawings','3'),
    ('4','الإيرادات','revenue','grp_revenue',null),
    ('4100','مبيعات الذهب والمجوهرات','revenue','sales','4'),
    ('4110','مرتجعات المبيعات','revenue','sales_returns','4'),
    ('4200','ربح شراء الكسر','revenue','scrap_gain','4'),
    ('4300','ربح المصنعية من التجار','revenue','trader_making_gain','4'),
    ('4400','فروقات الذهب والتسكير','revenue','gold_diff_gain','4'),
    ('4500','خصومات مكتسبة','revenue','discount_gain','4'),
    ('5','المصاريف','expense','grp_expenses',null),
    ('5100','تكلفة البضاعة المباعة','expense','cogs','5'),
    ('5200','خياس الذهب','expense','gold_loss','5'),
    ('5300','خصومات ممنوحة','expense','discount_given','5'),
    ('5400','الرواتب','expense','payroll','5'),
    ('5500','تصاليح ذهب','expense','repairs_gold','5'),
    ('5600','هدايا من المخزون','expense','gifts','5'),
    ('5900','مصاريف عامة','expense','expenses','5')
  ) as t(code, name, type, system_key, parent_code) loop
    if exists (select 1 from public.gl_accounts where store_id = p_store and system_key = r.system_key) then continue; end if;
    select id into parent from public.gl_accounts where store_id = p_store and system_key = case r.parent_code
      when '1' then 'grp_assets' when '2' then 'grp_liabilities' when '3' then 'grp_equity'
      when '4' then 'grp_revenue' when '5' then 'grp_expenses' end;
    insert into public.gl_accounts (store_id, code, name, type, system_key, parent_id)
    values (p_store, r.code, r.name, r.type, r.system_key, parent) on conflict (store_id, code) do nothing;
  end loop;
end $$;
revoke all on function public.gm_seed_gl_accounts(uuid) from public, anon, authenticated;
do $$ declare s uuid; begin for s in select id from public.stores loop perform public.gm_seed_gl_accounts(s); end loop; end $$;
-- the inventory account now holds pieces and weight gold together (production moves gold between them)
update public.gl_accounts set name = 'مخزون الذهب (قطع وكسر وذهب بالوزن)'
 where system_key = 'inventory_pieces' and name = 'مخزون القطع الذهبية';

-- ───── posting errors ─────
create table if not exists public.gl_post_errors (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid references public.stores(id) on delete cascade,
  source_table text not null,
  source_id    uuid not null,
  message      text,
  created_at   timestamptz not null default now(),
  unique (source_table, source_id)
);
create index if not exists gl_post_errors_store_idx on public.gl_post_errors (store_id);
alter table public.gl_post_errors enable row level security;
alter table public.gl_post_errors force row level security;
drop policy if exists gl_post_errors_select on public.gl_post_errors;
create policy gl_post_errors_select on public.gl_post_errors for select to authenticated
  using (public.has_permission('view_reports', store_id));

-- ───── building blocks ─────
create or replace function public.gm_gl_acc(p_store uuid, p_key text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.gl_accounts where store_id = p_store and system_key = p_key;
$$;

-- New entry, or null when the date is before the books start.
create or replace function public.gm_gl_new_entry(p_store uuid, p_date date, p_table text, p_id uuid, p_memo text, p_currency text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare e uuid; start_d date;
begin
  select gl_start_date into start_d from public.stores where id = p_store;
  if start_d is null or p_date is null or p_date < start_d then return null; end if;
  insert into public.gl_entries (store_id, entry_date, source_table, source_id, memo, currency, created_by)
  values (p_store, p_date, p_table, p_id, p_memo, p_currency,
          (select id from public.staff where user_id = auth.uid() and store_id = p_store limit 1))
  returning id into e;
  return e;
end $$;

-- p_amount: + debit, − credit. p_gold: + into the account, − out of it.
create or replace function public.gm_gl_add(p_entry uuid, p_store uuid, p_key text, p_amount numeric, p_gold numeric default 0,
                                            p_ptype text default null, p_pid uuid default null, p_memo text default null, p_account uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare a uuid := coalesce(p_account, public.gm_gl_acc(p_store, p_key)); amt numeric := round(coalesce(p_amount, 0), 2); g numeric := round(coalesce(p_gold, 0), 3);
begin
  if p_entry is null or (amt = 0 and g = 0) then return; end if;
  if a is null then raise exception 'حساب % غير موجود في دليل الحسابات', p_key; end if;
  insert into public.gl_lines (entry_id, store_id, account_id, debit, credit, gold_24k, party_type, party_id, memo)
  values (p_entry, p_store, a, greatest(amt, 0), greatest(-amt, 0), g, p_ptype, case when p_ptype is null then null else p_pid end, p_memo);
end $$;

-- Close an entry: gold column balanced on p_gold_key, rounding cents to gold_diff_gain,
-- a real imbalance is an error, an entry without lines is removed.
create or replace function public.gm_gl_finish(p_entry uuid, p_store uuid, p_gold_key text default 'gold_position')
returns void language plpgsql security definer set search_path = public as $$
declare d numeric; g numeric;
begin
  if p_entry is null then return; end if;
  select coalesce(sum(debit - credit), 0), coalesce(sum(gold_24k), 0) into d, g from public.gl_lines where entry_id = p_entry;
  if g <> 0 then perform public.gm_gl_add(p_entry, p_store, p_gold_key, 0, -g, null, null, 'موازنة الذهب'); end if;
  if abs(d) > 0.05 then raise exception 'القيد غير متوازن بفرق %', d; end if;
  if d <> 0 then perform public.gm_gl_add(p_entry, p_store, 'gold_diff_gain', -d, 0, null, null, 'فرق تقريب'); end if;
  if not exists (select 1 from public.gl_lines where entry_id = p_entry) then delete from public.gl_entries where id = p_entry; end if;
end $$;

create or replace function public.gm_gl_cash_key(p_box text)
returns text language sql immutable as $$ select case when p_box = 'bank' then 'bank' else 'cash_main' end $$;

-- ───── invoices (sale / return / purchases) ─────
create or replace function public.gm_gl_build_invoice(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  i record; it record; e uuid; vm numeric;
  pkey text; ptype text; pid uuid;
  sgn numeric; rev numeric; vat numeric; w numeric; k numeric; price numeric; gv numeric; fab numeric; dia numeric; acc numeric; per_g numeric;
  t_rev numeric := 0; t_vat numeric := 0; t_gv numeric := 0; t_fab numeric := 0; t_dia numeric := 0; t_acc numeric := 0; t_w24 numeric := 0;
  t_total numeric := 0; t_pos numeric := 0; t_gain numeric := 0; t_diaBuy numeric := 0;
begin
  select * into i from public.invoices where id = p_id;
  if not found or i.status = 'cancelled' then return; end if;
  e := public.gm_gl_new_entry(i.store_id, (i.created_at at time zone 'Asia/Dubai')::date, 'invoices', i.id,
       coalesce(i.invoice_number, '') , i.currency);
  if e is null then return; end if;
  select 1 + coalesce(vat_rate, 0) / 100.0 into vm from public.stores where id = i.store_id;
  if i.trader_id is not null then pkey := 'traders'; ptype := 'trader'; pid := i.trader_id;
  else pkey := 'customers'; ptype := 'customer'; pid := i.customer_id; end if;

  if i.type in ('sale', 'sell', 'return') then
    for it in
      select ii.*, p.cost_fabrication_per_gram p_cost, p.purchase_cost p_purchase, p.accent_diamond_carat p_ac, p.accent_diamond_price_per_carat p_ap,
             l.cost_fabrication_per_gram l_cost, d.diamond_carat d_c, d.diamond_price_per_carat d_p, d.has_gold d_hg, d.gold_cost_fabrication_per_gram d_cost,
             (select gp.price_per_gram from public.gold_prices gp where gp.store_id = i.store_id and gp.karat = ii.karat) live_price
        from public.invoice_items ii
        left join public.pieces p on p.id = ii.piece_id
        left join public.gold_stock_lots l on l.id = ii.gold_stock_lot_id
        left join public.diamond_pieces d on d.id = ii.diamond_piece_id
       where ii.invoice_id = i.id
    loop
      -- same formula as gmLineProfit (gm-profit.js)
      sgn := case when i.type = 'return' or coalesce(it.line_total, 0) < 0 then -1 else 1 end;
      rev := sgn * abs(coalesce(it.line_total, 0));
      vat := rev - rev / vm;
      w := coalesce(it.accounting_weight_grams, it.weight_grams, 0);
      k := coalesce(it.karat, 0);
      price := coalesce(it.gold_price_per_gram, it.live_price, 0);
      gv := sgn * w * price;
      per_g := coalesce(it.p_cost, it.l_cost, case when it.d_hg then it.d_cost end, 0);
      fab := case when it.piece_id is null and it.diamond_piece_id is null and coalesce(it.fabrication_fee, 0) <> 0
                  then sgn * it.fabrication_fee else sgn * w * per_g end;
      dia := case when it.diamond_piece_id is not null then sgn * coalesce(it.d_c, 0) * coalesce(it.d_p, 0) else 0 end;
      acc := case when it.piece_id is not null then sgn * coalesce(it.p_ac, 0) * coalesce(it.p_ap, 0) else 0 end;
      if it.piece_id is not null and it.p_purchase is not null then gv := sgn * it.p_purchase; fab := 0; acc := 0; end if;
      t_rev := t_rev + rev; t_vat := t_vat + vat; t_gv := t_gv + gv; t_fab := t_fab + fab; t_dia := t_dia + dia; t_acc := t_acc + acc;
      t_w24 := t_w24 + sgn * w * k / 24;
    end loop;
    perform public.gm_gl_add(e, i.store_id, pkey, t_rev, 0, ptype, pid, 'قيمة الفاتورة');
    perform public.gm_gl_add(e, i.store_id, case when i.type = 'return' then 'sales_returns' else 'sales' end, -(t_rev - t_vat), 0, null, null, 'المبيع بدون ضريبة');
    perform public.gm_gl_add(e, i.store_id, 'vat_out', -t_vat, 0, null, null, 'ضريبة المخرجات');
    perform public.gm_gl_add(e, i.store_id, 'cogs', t_gv + t_fab + t_dia + t_acc, 0, null, null, 'كلفة المباع (ذهب + مصنعية + ألماس)');
    perform public.gm_gl_add(e, i.store_id, 'inventory_pieces', -(t_fab + t_acc), -t_w24, null, null, 'خروج من المخزون');
    perform public.gm_gl_add(e, i.store_id, 'inventory_diamonds', -t_dia, 0, null, null, 'ألماس مباع');
    perform public.gm_gl_add(e, i.store_id, 'gold_position', -t_gv, 0, null, null, 'قيمة الذهب المباع');
    perform public.gm_gl_finish(e, i.store_id);

  elsif i.type in ('buyRetail', 'buyTrader') then
    for it in
      select ii.* from public.invoice_items ii where ii.invoice_id = i.id
    loop
      t_total := t_total + coalesce(it.line_total, 0);
      w := coalesce(it.weight_grams, 0); k := coalesce(it.karat, 0);
      if it.diamond_stock_lot_id is not null or it.diamond_piece_id is not null then
        t_diaBuy := t_diaBuy + coalesce(it.line_total, 0);
      elsif i.type = 'buyRetail' and it.gold_stock_lot_id is not null and it.gold_price_per_gram is not null then
        -- scrap bought below the shop price: the difference is profit (financial report «ربح الكسر»)
        t_pos := t_pos + w * it.gold_price_per_gram;
        t_gain := t_gain + w * it.gold_price_per_gram - coalesce(it.line_total, 0);
        t_w24 := t_w24 + w * k / 24;
      else
        t_pos := t_pos + coalesce(it.line_total, 0);
        t_w24 := t_w24 + w * k / 24;
      end if;
    end loop;
    perform public.gm_gl_add(e, i.store_id, pkey, -t_total, 0, ptype, pid, 'قيمة المشتريات');
    perform public.gm_gl_add(e, i.store_id, 'vat_in', coalesce(i.vat_amount, 0), 0, null, null, 'ضريبة المدخلات');
    perform public.gm_gl_add(e, i.store_id, 'gold_position', t_pos - coalesce(i.vat_amount, 0), 0, null, null, 'قيمة الذهب المشترى');
    perform public.gm_gl_add(e, i.store_id, 'inventory_pieces', 0, t_w24, null, null, 'دخول ذهب للمخزون');
    perform public.gm_gl_add(e, i.store_id, 'inventory_diamonds', t_diaBuy, 0, null, null, 'ألماس مشترى');
    perform public.gm_gl_add(e, i.store_id, 'scrap_gain', -t_gain, 0, null, null, 'ربح شراء الكسر');
    perform public.gm_gl_finish(e, i.store_id);
  else
    perform public.gm_gl_add(e, i.store_id, pkey, coalesce(i.total_amount, 0), 0, ptype, pid, 'نوع فاتورة غير معروف: ' || coalesce(i.type, ''));
    perform public.gm_gl_add(e, i.store_id, 'suspense', -coalesce(i.total_amount, 0), 0, null, null, 'بحاجة لتصنيف');
    perform public.gm_gl_finish(e, i.store_id);
  end if;
end $$;

-- ───── cash movements not owned by another document ─────
create or replace function public.gm_gl_build_cash(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c record; i record; e uuid; amt numeric;
begin
  select * into c from public.cash_movements where id = p_id;
  if not found then return; end if;
  -- these rows are posted inside their own document's entry
  if c.trader_movement_id is not null
     or exists (select 1 from public.customer_debts d where d.cash_movement_id = c.id)
     or exists (select 1 from public.expense_entries x where x.cash_movement_id = c.id) then return; end if;
  e := public.gm_gl_new_entry(c.store_id, (c.created_at at time zone 'Asia/Dubai')::date, 'cash_movements', c.id, c.description, c.currency);
  if e is null then return; end if;
  amt := case when c.direction = 'in' then 1 else -1 end * coalesce(c.amount, 0);
  perform public.gm_gl_add(e, c.store_id, public.gm_gl_cash_key(c.box), amt, 0, null, null, c.description);
  if c.invoice_id is not null then
    select * into i from public.invoices where id = c.invoice_id;
    if i.trader_id is not null then
      perform public.gm_gl_add(e, c.store_id, 'traders', -amt, 0, 'trader', i.trader_id, 'دفعة فاتورة ' || coalesce(i.invoice_number, ''));
    else
      perform public.gm_gl_add(e, c.store_id, 'customers', -amt, 0, 'customer', i.customer_id, 'دفعة فاتورة ' || coalesce(i.invoice_number, ''));
    end if;
  elsif c.description ~ '^(عربون|استرجاع عربون)' then
    perform public.gm_gl_add(e, c.store_id, 'customer_deposits', -amt, 0, null, null, c.description);
  else
    perform public.gm_gl_add(e, c.store_id, 'suspense', -amt, 0, null, null, coalesce(c.description, 'حركة صندوق'));
  end if;
  perform public.gm_gl_finish(e, c.store_id);
end $$;

-- ───── trader movements (with their cash rows) ─────
create or replace function public.gm_gl_build_tm(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  m record; pc record; e uuid; s numeric; money numeric; gold numeric; cash_total numeric := 0; rest numeric;
  r record; gold_key text := 'inventory_pieces'; k numeric; billed numeric; piece_acc numeric; per_g numeric;
  cost numeric; diff24 numeric; price24 numeric;
begin
  select * into m from public.trader_movements where id = p_id;
  if not found then return; end if;
  e := public.gm_gl_new_entry(m.store_id, (m.created_at at time zone 'Asia/Dubai')::date, 'trader_movements', m.id,
       coalesce(m.voucher_no, m.batch_ref, m.source), m.currency);
  if e is null then return; end if;
  -- trader balance as in ledger-ar.html: debt_decrease = the trader owes more
  s := case when m.movement_type = 'debt_decrease' then 1 else -1 end;
  money := s * coalesce(m.fab_fee_amount, 0);
  gold := s * coalesce(m.gold_24k_equivalent, 0);
  perform public.gm_gl_add(e, m.store_id, 'traders', money, gold, 'trader', m.trader_id, m.notes);
  for r in select * from public.cash_movements where trader_movement_id = m.id loop
    perform public.gm_gl_add(e, m.store_id, public.gm_gl_cash_key(r.box),
      case when r.direction = 'in' then 1 else -1 end * coalesce(r.amount, 0), 0, null, null, r.description);
    cash_total := cash_total + case when r.direction = 'in' then 1 else -1 end * coalesce(r.amount, 0);
  end loop;
  rest := -(money + cash_total);

  if m.source = 'stock_received' then
    perform public.gm_gl_add(e, m.store_id, 'inventory_pieces', rest, 0, null, null, 'مصنعية بضاعة مستلمة');
  elsif m.source = 'stock_given' then
    -- same as gmTraderGiveProfit (gm-profit.js)
    k := coalesce(m.karat, 0);
    select * into pc from public.pieces where id = m.piece_id;   -- all nulls when there is no piece
    billed := case when k > 0 and coalesce(m.gold_24k_equivalent, 0) <> 0 then m.gold_24k_equivalent * 24 / k
                   else coalesce(m.accounting_weight_grams, m.weight_grams, 0) end;
    piece_acc := coalesce(m.piece_acc_weight, pc.accounting_weight_grams, pc.weight_grams, billed);
    -- s = +1 for goods going out to the trader (the usual case); a reversed row flips every line
    if m.sale_cost is not null then
      cost := m.sale_cost;
      per_g := coalesce(pc.cost_fabrication_per_gram, m.cost_fab_per_gram, 0);
      perform public.gm_gl_add(e, m.store_id, 'inventory_pieces', -s * piece_acc * per_g, -s * piece_acc * k / 24, null, null, 'قطعة بسعر ثابت');
      perform public.gm_gl_add(e, m.store_id, 'gold_position', -s * (cost - piece_acc * per_g), 0, null, null, 'قيمة ذهب القطعة');
      perform public.gm_gl_add(e, m.store_id, 'trader_making_gain', rest + s * cost, 0, null, null, 'ربح القطعة');
    else
      per_g := coalesce(pc.cost_fabrication_per_gram, m.cost_fab_per_gram, 0);
      cost := piece_acc * per_g;
      diff24 := (billed - piece_acc) * k / 24;
      price24 := coalesce(m.gold_price_24k,
                 (select gp.price_per_gram from public.gold_prices gp where gp.store_id = m.store_id and gp.karat = 24), 0);
      perform public.gm_gl_add(e, m.store_id, 'inventory_pieces', -s * cost, -s * piece_acc * k / 24, null, null, 'خروج للتاجر بالكلفة');
      perform public.gm_gl_add(e, m.store_id, 'trader_making_gain', rest + s * cost, 0, null, null, 'ربح المصنعية');
      perform public.gm_gl_add(e, m.store_id, 'gold_position', s * diff24 * price24, 0, null, null, 'فرق الذهب');
      perform public.gm_gl_add(e, m.store_id, 'gold_diff_gain', -s * diff24 * price24, 0, null, null, 'ربح فرق الذهب');
    end if;
    gold_key := 'gold_position';
  elsif m.source in ('settlement', 'scrap_given') then
    perform public.gm_gl_add(e, m.store_id, 'suspense', rest, 0, null, null, 'تسوية نقدية بدون حركة صندوق');
  elsif m.source in ('cash_in', 'cash_out') then
    perform public.gm_gl_add(e, m.store_id, 'suspense', rest, 0, null, null, 'دفعة بدون حركة صندوق');
  elsif m.source = 'gold_to_cash' then
    perform public.gm_gl_add(e, m.store_id, 'gold_position', rest, 0, null, null, 'تسكير ذهب بنقد');
    gold_key := 'gold_position';
  elsif m.source = 'discount' then
    perform public.gm_gl_add(e, m.store_id, case when m.movement_type = 'debt_increase' then 'discount_given' else 'discount_gain' end,
      rest, 0, null, null, 'خصم');
  elsif m.source = 'opening_balance' then
    perform public.gm_gl_add(e, m.store_id, 'opening_balance', rest, 0, null, null, 'رصيد افتتاحي');
    gold_key := 'opening_balance';
  else
    perform public.gm_gl_add(e, m.store_id, 'suspense', rest, 0, null, null, 'حركة تاجر: ' || coalesce(m.source, ''));
    gold_key := 'suspense';
  end if;
  perform public.gm_gl_finish(e, m.store_id, gold_key);
end $$;

-- ───── customer debt rows (only those that are not part of an invoice) ─────
create or replace function public.gm_gl_build_debt(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d record; c record; e uuid; s numeric; amt numeric; cash_amt numeric;
begin
  select * into d from public.customer_debts where id = p_id;
  if not found then return; end if;
  -- invoices post the whole sale; the unpaid part they leave on the customer is already in the books
  if d.source in ('allocation', 'invoice_edit', 'return_credit') or (d.source is null and d.invoice_id is not null) then return; end if;
  e := public.gm_gl_new_entry(d.store_id, (d.created_at at time zone 'Asia/Dubai')::date, 'customer_debts', d.id, d.notes, d.currency);
  if e is null then return; end if;
  s := case when d.movement_type = 'debt_increase' then 1 else -1 end;
  amt := s * coalesce(d.cash_amount, 0);
  perform public.gm_gl_add(e, d.store_id, 'customers', amt, s * coalesce(d.gold_grams_24k, 0), 'customer', d.customer_id, d.notes);
  if d.cash_movement_id is not null then
    select * into c from public.cash_movements where id = d.cash_movement_id;
    cash_amt := case when c.direction = 'in' then 1 else -1 end * coalesce(c.amount, 0);
    perform public.gm_gl_add(e, d.store_id, public.gm_gl_cash_key(c.box), cash_amt, 0, null, null, c.description);
    perform public.gm_gl_add(e, d.store_id, 'suspense', -(amt + cash_amt), 0, null, null, 'فرق بين الدين وحركة الصندوق');
  elsif d.source = 'discount' then
    perform public.gm_gl_add(e, d.store_id, 'discount_given', -amt, 0, null, null, 'خصم للزبون');
  elsif d.source = 'deposit' then
    perform public.gm_gl_add(e, d.store_id, 'customer_deposits', -amt, 0, null, null, 'عربون مستعمل');
  elsif d.source = 'opening_balance' then
    perform public.gm_gl_add(e, d.store_id, 'opening_balance', -amt, 0, null, null, 'رصيد افتتاحي');
  else
    perform public.gm_gl_add(e, d.store_id, 'suspense', -amt, 0, null, null, 'حركة زبون بدون حركة صندوق: ' || coalesce(d.source, ''));
  end if;
  perform public.gm_gl_finish(e, d.store_id, 'inventory_pieces');
end $$;

-- ───── expenses (with their cash row, gift or repair gold) ─────
create or replace function public.gm_gl_build_expense(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare x record; c record; g record; e uuid; acc uuid; key text := 'expenses'; cash_amt numeric; gold_out numeric;
begin
  select * into x from public.expense_entries where id = p_id;
  if not found then return; end if;
  e := public.gm_gl_new_entry(x.store_id, (x.created_at at time zone 'Asia/Dubai')::date, 'expense_entries', x.id, x.description);
  if e is null then return; end if;
  select * into g from public.inventory_gifts where expense_entry_id = x.id and status is distinct from 'reverted' limit 1;
  select gl_account_id into acc from public.expense_categories where id = x.category_id;
  if acc is null then
    key := case when g.id is not null then 'gifts'
                when exists (select 1 from public.repair_gold_lines r where r.expense_entry_id = x.id) then 'repairs_gold'
                else 'expenses' end;
  end if;
  perform public.gm_gl_add(e, x.store_id, key, coalesce(x.amount, 0), 0, null, null, x.description, acc);
  if x.cash_movement_id is not null then
    select * into c from public.cash_movements where id = x.cash_movement_id;
    cash_amt := case when c.direction = 'in' then 1 else -1 end * coalesce(c.amount, 0);
    perform public.gm_gl_add(e, x.store_id, public.gm_gl_cash_key(c.box), cash_amt, 0, null, null, c.description);
    perform public.gm_gl_add(e, x.store_id, 'suspense', -(coalesce(x.amount, 0) + cash_amt), 0, null, null, 'فرق بين المصروف وحركة الصندوق');
  elsif g.id is not null then
    perform public.gm_gl_add(e, x.store_id, 'inventory_pieces', -coalesce(g.fabrication_cost, 0),
      -coalesce(g.accounting_weight_grams, g.weight_grams, 0) * coalesce(g.karat, 0) / 24, null, null, 'قطعة هدية');
    perform public.gm_gl_add(e, x.store_id, 'gold_position', -(coalesce(x.amount, 0) - coalesce(g.fabrication_cost, 0)), 0, null, null, 'قيمة ذهب الهدية');
  elsif exists (select 1 from public.repair_gold_lines r where r.expense_entry_id = x.id) then
    select coalesce(sum(r.grams * r.karat / 24.0), 0) into gold_out from public.repair_gold_lines r where r.expense_entry_id = x.id;
    perform public.gm_gl_add(e, x.store_id, 'inventory_pieces', 0, -gold_out, null, null, 'ذهب من صندوق الكسر');
    perform public.gm_gl_add(e, x.store_id, 'gold_position', -coalesce(x.amount, 0), 0, null, null, 'قيمة ذهب التصليح');
  else
    perform public.gm_gl_add(e, x.store_id, 'suspense', -coalesce(x.amount, 0), 0, null, null, 'مصروف بدون حركة صندوق');
  end if;
  perform public.gm_gl_finish(e, x.store_id);
end $$;

-- ───── gold loss / scrap sale ─────
create or replace function public.gm_gl_build_loss(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; e uuid;
begin
  select * into l from public.gold_loss_log where id = p_id;
  if not found or l.cancelled_at is not null then return; end if;
  e := public.gm_gl_new_entry(l.store_id, (coalesce(l.happened_at, l.created_at) at time zone 'Asia/Dubai')::date, 'gold_loss_log', l.id, l.notes);
  if e is null then return; end if;
  if l.kind = 'scrap_sale' then
    -- value = program value − received: negative = profit
    perform public.gm_gl_add(e, l.store_id, 'gold_diff_gain', coalesce(l.value, 0), 0, null, null, 'بيع كسر');
    perform public.gm_gl_add(e, l.store_id, 'gold_position', -coalesce(l.value, 0), 0, null, null, 'بيع كسر');
  else
    perform public.gm_gl_add(e, l.store_id, 'gold_loss', coalesce(l.value, 0), 0, null, null, 'خياس الذهب');
    perform public.gm_gl_add(e, l.store_id, 'inventory_pieces', 0, -coalesce(l.grams_24k, 0), null, null, 'ذهب مفقود');
    perform public.gm_gl_add(e, l.store_id, 'gold_position', -coalesce(l.value, 0), 0, null, null, 'قيمة الخياس');
  end if;
  perform public.gm_gl_finish(e, l.store_id);
end $$;

-- ───── stock voucher lines: goods at cost to/from intermediaries, gifts, scrap sale ─────
create or replace function public.gm_gl_build_svl(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v record; e uuid; s numeric; w24 numeric;
begin
  select l.*, sv.created_at sv_date, sv.voucher_number into v
    from public.stock_voucher_lines l join public.stock_vouchers sv on sv.id = l.voucher_id where l.id = p_id;
  if not found then return; end if;
  e := public.gm_gl_new_entry(v.store_id, (v.sv_date at time zone 'Asia/Dubai')::date, 'stock_voucher_lines', v.id, v.voucher_number);
  if e is null then return; end if;
  s := case when v.direction = 'in' then 1 else -1 end;   -- in = back into the shop's stock
  w24 := coalesce(v.accounting_weight_grams, v.weight_grams, 0) * coalesce(v.karat, 0) / 24;
  perform public.gm_gl_add(e, v.store_id, 'inventory_pieces', s * coalesce(v.cost_value, 0), s * w24, null, null, coalesce(v.barcode, 'سطر سند'));
  perform public.gm_gl_add(e, v.store_id, 'modification_wip', -s * coalesce(v.cost_value, 0), -s * w24, null, null, 'طرف السند');
  perform public.gm_gl_finish(e, v.store_id);
end $$;

-- ───── dispatcher: rebuild one document; a failure is logged, never raised ─────
create or replace function public.gm_gl_post(p_table text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if p_id is null then return; end if;
  begin
    delete from public.gl_entries where source_table = p_table and source_id = p_id;
    delete from public.gl_post_errors where source_table = p_table and source_id = p_id;
    case p_table
      when 'invoices' then perform public.gm_gl_build_invoice(p_id);
      when 'cash_movements' then perform public.gm_gl_build_cash(p_id);
      when 'trader_movements' then perform public.gm_gl_build_tm(p_id);
      when 'customer_debts' then perform public.gm_gl_build_debt(p_id);
      when 'expense_entries' then perform public.gm_gl_build_expense(p_id);
      when 'gold_loss_log' then perform public.gm_gl_build_loss(p_id);
      when 'stock_voucher_lines' then perform public.gm_gl_build_svl(p_id);
      else null;
    end case;
  exception when others then
    execute format('select store_id from public.%I where id = $1', p_table) into sid using p_id;
    insert into public.gl_post_errors (store_id, source_table, source_id, message)
    values (sid, p_table, p_id, sqlerrm)
    on conflict (source_table, source_id) do update set message = excluded.message, created_at = now();
  end;
end $$;

-- ───── triggers ─────
create or replace function public.gm_gl_on_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(coalesce(new, old)); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; r record;
begin
  -- quick exit for anything dated before every company's books start
  if coalesce((j->>'created_at')::timestamptz, now()) < (select min(gl_start_date) from public.stores)
     and (o is null or (o->>'created_at')::timestamptz < (select min(gl_start_date) from public.stores)) then
    return null;
  end if;
  case tg_table_name
    when 'invoices' then perform public.gm_gl_post('invoices', (j->>'id')::uuid);
    when 'invoice_items' then
      perform public.gm_gl_post('invoices', (j->>'invoice_id')::uuid);
      if o is not null and o->>'invoice_id' is distinct from j->>'invoice_id' then perform public.gm_gl_post('invoices', (o->>'invoice_id')::uuid); end if;
    when 'cash_movements' then
      perform public.gm_gl_post('cash_movements', (j->>'id')::uuid);
      perform public.gm_gl_post('trader_movements', (j->>'trader_movement_id')::uuid);
      if o is not null and o->>'trader_movement_id' is distinct from j->>'trader_movement_id' then
        perform public.gm_gl_post('trader_movements', (o->>'trader_movement_id')::uuid); end if;
      for r in select id from public.customer_debts where cash_movement_id = (j->>'id')::uuid loop perform public.gm_gl_post('customer_debts', r.id); end loop;
      for r in select id from public.expense_entries where cash_movement_id = (j->>'id')::uuid loop perform public.gm_gl_post('expense_entries', r.id); end loop;
    when 'trader_movements' then perform public.gm_gl_post('trader_movements', (j->>'id')::uuid);
    when 'customer_debts' then
      perform public.gm_gl_post('customer_debts', (j->>'id')::uuid);
      perform public.gm_gl_post('cash_movements', (j->>'cash_movement_id')::uuid);
      if o is not null then perform public.gm_gl_post('cash_movements', (o->>'cash_movement_id')::uuid); end if;
    when 'expense_entries' then
      perform public.gm_gl_post('expense_entries', (j->>'id')::uuid);
      perform public.gm_gl_post('cash_movements', (j->>'cash_movement_id')::uuid);
      if o is not null then perform public.gm_gl_post('cash_movements', (o->>'cash_movement_id')::uuid); end if;
    when 'inventory_gifts' then perform public.gm_gl_post('expense_entries', (j->>'expense_entry_id')::uuid);
    when 'repair_gold_lines' then perform public.gm_gl_post('expense_entries', (j->>'expense_entry_id')::uuid);
    when 'gold_loss_log' then perform public.gm_gl_post('gold_loss_log', (j->>'id')::uuid);
    when 'stock_voucher_lines' then perform public.gm_gl_post('stock_voucher_lines', (j->>'id')::uuid);
    else null;
  end case;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['invoices','invoice_items','cash_movements','trader_movements','customer_debts',
    'expense_entries','inventory_gifts','repair_gold_lines','gold_loss_log','stock_voucher_lines'] loop
    execute format('drop trigger if exists zz_gl_post on public.%I', t);
    execute format('create trigger zz_gl_post after insert or update or delete on public.%I
                    for each row execute function public.gm_gl_on_change()', t);
  end loop;
end $$;

revoke all on function public.gm_gl_on_change() from public, anon, authenticated;
revoke all on function public.gm_gl_post(text, uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_add(uuid, uuid, text, numeric, numeric, text, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_finish(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.gm_gl_new_entry(uuid, date, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.gm_gl_acc(uuid, text) from public, anon, authenticated;
revoke all on function public.gm_gl_build_invoice(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_cash(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_tm(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_debt(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_expense(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_loss(uuid) from public, anon, authenticated;
revoke all on function public.gm_gl_build_svl(uuid) from public, anon, authenticated;
