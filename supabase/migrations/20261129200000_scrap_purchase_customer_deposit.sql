-- Buying scrap from a customer (بشار 2026-11-29): the seller is a real customer, and the amount is either
-- paid in cash or kept as a deposit (عربون) on the customer's account. Non-destructive: one new nullable column.
alter table public.customer_deposits add column if not exists source_invoice_id uuid references public.invoices(id);
create index if not exists customer_deposits_source_invoice_idx on public.customer_deposits (source_invoice_id) where source_invoice_id is not null;

CREATE OR REPLACE FUNCTION public.post_purchase_invoice(p jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  sid uuid := nullif(p->>'store_id','')::uuid;
  ref uuid := nullif(p->>'client_ref','')::uuid;
  typ text := p->>'type';
  pm text := p->>'payment_method';
  tid uuid := nullif(p->>'trader_id','')::uuid;
  sid_type text := nullif(p->>'seller_id_type','');
  cid uuid := nullif(p->>'customer_id','')::uuid; cu record; dep_no text;
  photos jsonb := case when jsonb_typeof(p->'bulk_photos') = 'array' and jsonb_array_length(p->'bulk_photos') > 0 then p->'bulk_photos' end;
  me uuid; inv_id uuid; inv_no text; ex record;
  pcur text := nullif(upper(trim(p->>'pay_currency')), '');
  prate numeric := nullif(p->>'pay_fx_rate', '')::numeric;
  bd jsonb := case when jsonb_typeof(p->'pay_breakdown') = 'array' and jsonb_array_length(p->'pay_breakdown') > 0 then p->'pay_breakdown' end;
  bd_sum numeric;
  it jsonb; mode text; price numeric; w numeric; k int; fee numeric; fee_vat numeric; carat numeric; ppc numeric;
  has_gold boolean;
  total numeric := 0; fab_total numeric := 0; vat_total numeric := 0;
  new_id uuid; bc text; chk numeric; codes jsonb := '[]';
begin
  if sid is null then raise exception 'المحل غير محدد'; end if;
  if not has_permission('create_invoice', sid) then
    raise exception 'ليس لديك صلاحية إنشاء فاتورة شراء' using errcode = '42501';
  end if;
  if ref is not null then
    select id, invoice_number into ex from invoices where client_ref = ref and store_id = sid;
    if found then return jsonb_build_object('id', ex.id, 'invoice_number', ex.invoice_number, 'duplicate', true); end if;
  end if;
  if typ is null or typ not in ('buyTrader', 'buyRetail') then raise exception 'نوع فاتورة الشراء غير معروف'; end if;
  if pm is null or pm not in ('cash', 'credit', 'deposit') then raise exception 'طريقة دفع غير معروفة'; end if;
  -- buying scrap from a customer (بشار 2026-11-29): paid in cash, or kept as a deposit (عربون) on the customer's account
  if typ = 'buyRetail' and pm = 'credit' then raise exception 'اختر طريقة الدفع: نقداً أو عربون لحساب الزبون'; end if;
  if typ = 'buyTrader' and pm = 'deposit' then raise exception 'العربون لحساب الزبون متاح فقط للشراء من زبون'; end if;
  if typ = 'buyTrader' then
    if tid is null or not exists (select 1 from traders where id = tid and store_id in (select org_store_ids(sid))) then
      raise exception 'الرجاء اختيار تاجر من نفس المحل';
    end if;
  else
    tid := null;
    if cid is not null then
      select id, name into cu from customers where id = cid and store_id in (select org_store_ids(sid));
      if cu.id is null then raise exception 'الزبون غير موجود في هذه المنشأة'; end if;
    end if;
    if pm = 'deposit' then
      if cid is null then raise exception 'اختر الزبون لتسجيل المبلغ عربوناً على حسابه'; end if;
      if not (has_permission('edit_customers', sid) or has_permission('manage_daily_cashbox', sid)) then
        raise exception 'ليس لديك صلاحية تسجيل العربون' using errcode = '42501';
      end if;
    end if;
  end if;
  if typ = 'buyTrader' then cid := null; end if;
  if sid_type is not null and sid_type not in ('emirates_id', 'passport', 'other') then
    raise exception 'نوع مستند الهوية غير معروف';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'الفاتورة فارغة — أضف قطعة واحدة على الأقل';
  end if;
  if pcur is not null then
    if pcur !~ '^[A-Z]{3}$' then raise exception 'رمز عملة غير صحيح'; end if;
    if pcur = (select upper(coalesce(currency, 'AED')) from stores where id = sid) then pcur := null; prate := null;
    elsif prate is null or prate <= 0 then raise exception 'أدخل سعر صرف صحيحاً لعملة %', pcur; end if;
  else prate := null; end if;
  select id into me from staff where user_id = auth.uid() and store_id = sid limit 1;

  for it in select * from jsonb_array_elements(p->'items') loop
    mode := coalesce(it->>'mode', 'piece');
    if mode not in ('piece', 'bulk', 'diamond', 'diamond_bulk') then raise exception 'نوع سطر غير معروف: %', mode; end if;
    price := round(coalesce(nullif(it->>'price','')::numeric, 0), 2);
    fee := round(coalesce(nullif(it->>'fab_fee','')::numeric, 0), 2);
    fee_vat := case when typ = 'buyTrader' then round(coalesce(nullif(it->>'fab_fee_vat','')::numeric, 0), 2) else 0 end;
    if price < 0 or fee < 0 or fee_vat < 0 then raise exception 'مبلغ سالب بأحد السطور'; end if;
    if mode in ('piece', 'bulk') then
      w := nullif(it->>'weight','')::numeric; k := nullif(it->>'karat','')::int;
      if w is null or w <= 0 then raise exception 'وزن غير صحيح بأحد السطور'; end if;
      if k is null or k < 1 or k > 24 then raise exception 'عيار غير صحيح بأحد السطور'; end if;
    elsif mode = 'diamond' then
      carat := nullif(it->>'diamond_carat','')::numeric;
      if carat is null or carat <= 0 then raise exception 'وزن الماس غير صحيح'; end if;
      if coalesce((it->>'has_gold')::boolean, false) then
        w := nullif(it->>'gold_weight','')::numeric; k := nullif(it->>'gold_karat','')::int;
        if w is null or w <= 0 or k is null or k < 1 or k > 24 then raise exception 'وزن أو عيار ذهب قطعة الماس غير صحيح'; end if;
      end if;
    else
      carat := nullif(it->>'diamond_carat','')::numeric;
      if carat is null or carat <= 0 then raise exception 'قيراط صندوق الماس غير صحيح'; end if;
    end if;
    total := total + price;
    fab_total := fab_total + fee;
    vat_total := vat_total + fee_vat;
  end loop;
  total := round(total, 2);
  if bd is not null then
    if pm <> 'cash' then bd := null;
    else
      if exists (select 1 from jsonb_array_elements(bd) b
                  where upper(coalesce(b->>'currency', '')) !~ '^[A-Z]{3}$'
                     or coalesce(nullif(b->>'amount', '')::numeric, 0) <= 0
                     or coalesce(nullif(b->>'rate', '')::numeric, 0) <= 0) then
        raise exception 'سطر غير صحيح في الدفع بعدة عملات (العملة والمبلغ وسعر الصرف مطلوبة)';
      end if;
      select sum((b->>'amount')::numeric / (b->>'rate')::numeric) into bd_sum from jsonb_array_elements(bd) b;
      if abs(bd_sum - total) >= 0.05 then
        raise exception 'مجموع المبالغ بالعملات (%) لا يساوي إجمالي الفاتورة (%)', round(bd_sum, 2), total;
      end if;
      select jsonb_agg(jsonb_build_object('currency', upper(b->>'currency'), 'amount', round((b->>'amount')::numeric, 2),
                                          'rate', (b->>'rate')::numeric, 'method', 'cash'))
        into bd from jsonb_array_elements(bd) b;
    end if;
  end if;

  inv_no := next_invoice_number(sid, 'PINV');
  insert into invoices (store_id, invoice_number, type, trader_id, counterparty_name, seller_id_type, seller_id_number,
      payment_method, fabrication_fees, vat_amount, total_amount, amount_paid, status, attachment_url, bulk_photos,
      created_by, client_ref, pay_currency, pay_fx_rate, pay_breakdown, customer_id)
    values (sid, inv_no, typ, tid,
      case when typ = 'buyRetail' then coalesce(nullif(trim(p->>'counterparty_name'), ''), cu.name) end,
      case when typ = 'buyRetail' then sid_type end,
      case when typ = 'buyRetail' then nullif(trim(p->>'seller_id_number'), '') end,
      pm, fab_total, case when typ = 'buyTrader' then vat_total else 0 end, total,
      case when pm in ('cash', 'deposit') then total else 0 end, case when pm in ('cash', 'deposit') then 'paid' else 'unpaid' end,
      nullif(p->>'attachment_url', ''), photos, me, ref, pcur, prate, bd, cid)
    returning id into inv_id;

  for it in select * from jsonb_array_elements(p->'items') loop
    mode := coalesce(it->>'mode', 'piece');
    price := round(coalesce(nullif(it->>'price','')::numeric, 0), 2);
    fee := round(coalesce(nullif(it->>'fab_fee','')::numeric, 0), 2);
    fee_vat := case when typ = 'buyTrader' then round(coalesce(nullif(it->>'fab_fee_vat','')::numeric, 0), 2) else 0 end;
    w := nullif(it->>'weight','')::numeric; k := nullif(it->>'karat','')::int;

    if mode = 'piece' then
      bc := next_piece_barcode(sid, 'gold');
      insert into pieces (store_id, barcode, weight_grams, karat, description_ar, status, created_by, box_name, cost_fabrication_per_gram, purchase_cost)
        values (sid, bc, w, k, it->>'description', 'available', me, coalesce(nullif(trim(it->>'box_name'), ''), 'قطع ذهبية'),
          case when typ = 'buyTrader' and w > 0 then round(fee / w, 2) end,
          case when pm in ('cash', 'deposit') and price > 0 then price end) returning id into new_id;
      codes := codes || to_jsonb(bc);
      insert into invoice_items (invoice_id, piece_id, barcode, karat, weight_grams, accounting_weight_grams,
          fabrication_fee, fabrication_fee_vat, line_total, description)
        values (inv_id, new_id, bc, k, w, w, fee, fee_vat, price, it->>'description');

    elsif mode = 'bulk' then
      insert into gold_stock_lots (store_id, karat, weight_grams_total, weight_grams_remaining, cost_fabrication_per_gram,
          trader_id, source_invoice_id, notes, box_name, created_by)
        values (sid, k, w, w, coalesce(nullif(it->>'fab_per_gram','')::numeric, 0), tid, inv_id, it->>'description',
          case when typ = 'buyRetail' then 'كسر ' || k end, me)
        returning id into new_id;
      insert into invoice_items (invoice_id, gold_stock_lot_id, karat, weight_grams, accounting_weight_grams,
          fabrication_fee, fabrication_fee_vat, line_total, description)
        values (inv_id, new_id, k, w, w, fee, fee_vat, price, it->>'description');

    elsif mode = 'diamond_bulk' then
      carat := nullif(it->>'diamond_carat','')::numeric;
      ppc := nullif(it->>'diamond_price_per_carat','')::numeric;
      insert into diamond_stock_lots (store_id, box_name, total_carat, remaining_carat, price_per_carat, trader_id,
          source_invoice_id, notes, created_by)
        values (sid, nullif(trim(it->>'box_name'), ''), carat, carat, ppc, tid, inv_id, it->>'description', me)
        returning id into new_id;
      insert into invoice_items (invoice_id, diamond_stock_lot_id, fabrication_fee, line_total, description)
        values (inv_id, new_id, 0, price, it->>'description');

    else
      has_gold := coalesce((it->>'has_gold')::boolean, false);
      w := case when has_gold then nullif(it->>'gold_weight','')::numeric end;
      k := case when has_gold then nullif(it->>'gold_karat','')::int end;
      bc := next_piece_barcode(sid, 'diamond');
      insert into diamond_pieces (store_id, barcode, has_gold, gold_weight_grams, gold_karat, gold_cost_fabrication_per_gram,
          diamond_carat, diamond_price_per_carat, shape, clarity, cut, color, certificate_lab, certificate_number,
          description_ar, status, created_by, box_name)
        values (sid, bc, has_gold, w, k, nullif(it->>'gold_fab_cost','')::numeric,
          nullif(it->>'diamond_carat','')::numeric, nullif(it->>'diamond_price_per_carat','')::numeric,
          nullif(it->>'shape',''), nullif(it->>'clarity',''), nullif(it->>'cut',''), nullif(it->>'color',''),
          nullif(it->>'cert_lab',''), nullif(it->>'cert_number',''), it->>'description', 'available', me,
          coalesce(nullif(trim(it->>'box_name'), ''), 'قطع ألماسية'))
        returning id into new_id;
      codes := codes || to_jsonb(bc);
      insert into invoice_items (invoice_id, diamond_piece_id, barcode, karat, weight_grams, accounting_weight_grams,
          fabrication_fee, line_total, description)
        values (inv_id, new_id, bc, k, w, w, 0, price, it->>'description');
    end if;

    if pm = 'credit' and typ = 'buyTrader' then
      insert into trader_movements (store_id, trader_id, invoice_id, movement_type, weight_grams, karat,
          gold_24k_equivalent, fab_fee_amount, notes, created_by)
        values (sid, tid, inv_id, 'debt_increase',
          case when mode in ('piece', 'bulk', 'diamond') then w end,
          case when mode in ('piece', 'bulk', 'diamond') then k end,
          case when mode in ('piece', 'bulk', 'diamond') and w is not null and k is not null then round(w * k / 24.0, 3) else 0 end,
          case when mode in ('diamond', 'diamond_bulk') then price else round(fee + fee_vat, 2) end,
          coalesce(nullif(it->>'description', ''), 'فاتورة شراء ' || inv_no), me);
    end if;
  end loop;

  -- «يدخل إلى الصندوق اليومي» unticked: the cash still leaves the main box, the daily box is left alone
  if not coalesce((p->>'daily')::boolean, true) then update invoices set skip_daily = true where id = inv_id; end if;
  if pm = 'cash' and total > 0 then
    insert into cash_movements (store_id, box, direction, amount, description, created_by, invoice_id)
      values (sid, 'main', 'out', total, 'دفع فاتورة شراء ' || inv_no, me, inv_id);
  end if;

  -- deposit: no cash moves now; the customer's account gets a credit (عربون) they can use on a sale or take back in cash.
  -- method cash + in_cashbox: a later refund pays it out of the box, and a sale using it gets the usual «عربون سابق» daily row.
  if pm = 'deposit' and total > 0 then
    perform pg_advisory_xact_lock(hashtext('deposit:' || sid));
    select 'DEP-' || lpad((coalesce(max(nullif(regexp_replace(deposit_number, '\D', '', 'g'), '')::int), 0) + 1)::text, 6, '0')
      into dep_no from customer_deposits where store_id = sid;
    insert into customer_deposits (store_id, deposit_number, customer_id, amount, method, items, notes, created_by, in_cashbox, source_invoice_id)
      values (sid, dep_no, cid, total, 'cash',
        (select jsonb_agg(jsonb_build_object('description',
            coalesce(nullif(x->>'description', ''), 'ذهب كسر') || coalesce(' — ' || nullif(x->>'weight', '') || ' غ', '')))
           from jsonb_array_elements(p->'items') x),
        'مقابل ذهب كسر — فاتورة شراء ' || inv_no, me, true, inv_id);
    insert into customer_debts (store_id, customer_id, invoice_id, movement_type, cash_amount, gold_grams_24k, notes, source, created_by)
      values (sid, cid, inv_id, 'debt_decrease', total, 0, 'عربون ' || dep_no, 'deposit', me);
  end if;

  select coalesce(sum(line_total), 0) into chk from invoice_items where invoice_id = inv_id;
  if abs(chk - total) > 0.01 then raise exception 'فحص محاسبي فشل: مجموع السطور % ≠ الإجمالي %', chk, total; end if;

  return jsonb_build_object('id', inv_id, 'invoice_number', inv_no, 'total', total, 'duplicate', false, 'barcodes', codes, 'deposit_number', dep_no);
exception when unique_violation then
  if ref is not null then
    select id, invoice_number into ex from invoices where client_ref = ref and store_id = sid;
    if found then return jsonb_build_object('id', ex.id, 'invoice_number', ex.invoice_number, 'duplicate', true); end if;
  end if;
  raise;
end $_$;

CREATE OR REPLACE FUNCTION public.cancel_invoice(target_invoice_id uuid, reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  inv record;
  actor_staff_id uuid;
begin
  select * into inv from public.invoices where id = target_invoice_id;
  if inv is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  if not public.has_permission('delete_invoice', inv.store_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if inv.status = 'cancelled' then raise exception 'ALREADY_CANCELLED'; end if;
  -- scrap bought as a deposit: the deposit goes with the invoice, unless the customer already used some of it
  if exists (select 1 from customer_deposits dp
               left join customer_deposit_remaining(dp.store_id) r on r.deposit_id = dp.id
              where dp.source_invoice_id = target_invoice_id and dp.status = 'active'
                and coalesce(r.remaining, 0) < dp.amount - 0.009) then
    raise exception 'رصيد عربون هذه الفاتورة استُخدم (في فاتورة بيع أو لتسديد دين على الزبون)، فلا يمكن إلغاؤها. ألغِ استخدامه أولاً أو سجّل سند صرف للزبون.';
  end if;
  update customer_deposits set status = 'refunded', refunded_at = now() where source_invoice_id = target_invoice_id and status = 'active';

  select id into actor_staff_id from public.staff where user_id = auth.uid() and store_id = inv.store_id limit 1;

  update public.invoices set status = 'cancelled' where id = target_invoice_id;

  if inv.type = 'sale' then
    update public.pieces set status = 'available'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null and returned_item_id is null);
    update public.pieces set status = 'sold'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null and returned_item_id is not null);
  elsif inv.type in ('buyTrader', 'buyRetail') then
    update public.pieces set status = 'cancelled'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null);
  end if;

  update public.gold_stock_lots set weight_grams_remaining = 0
    where source_invoice_id = target_invoice_id and weight_grams_remaining > 0;

  insert into public.cash_movements (store_id, box, direction, amount, currency, fx_amount, fx_currency, description, created_by, invoice_id)
  select store_id, box, case when direction = 'in' then 'out' else 'in' end, amount, currency, fx_amount, fx_currency,
         'إلغاء فاتورة ' || inv.invoice_number || coalesce(' — ' || reason, ''), actor_staff_id, target_invoice_id
  from public.cash_movements where invoice_id = target_invoice_id
    and coalesce(description, '') not like 'إلغاء فاتورة%' and coalesce(description, '') not like 'استعادة فاتورة%';

  insert into public.customer_debts (store_id, customer_id, invoice_id, movement_type, cash_amount, gold_grams_24k, notes, created_by)
  select store_id, customer_id, invoice_id,
         case when movement_type = 'debt_increase' then 'debt_decrease' else 'debt_increase' end,
         cash_amount, gold_grams_24k, 'إلغاء فاتورة ' || inv.invoice_number || coalesce(' — ' || reason, ''), actor_staff_id
  from public.customer_debts where invoice_id = target_invoice_id
    and coalesce(notes, '') not like 'إلغاء فاتورة%' and coalesce(notes, '') not like 'استعادة فاتورة%';

  insert into public.trader_movements (store_id, trader_id, invoice_id, movement_type, weight_grams, karat, gold_24k_equivalent, fab_fee_amount, notes)
  select store_id, trader_id, invoice_id,
         case when movement_type = 'debt_increase' then 'debt_decrease' else 'debt_increase' end,
         weight_grams, karat, gold_24k_equivalent, fab_fee_amount, 'إلغاء فاتورة ' || inv.invoice_number || coalesce(' — ' || reason, '')
  from public.trader_movements where invoice_id = target_invoice_id
    and coalesce(notes, '') not like 'إلغاء فاتورة%' and coalesce(notes, '') not like 'استعادة فاتورة%';
end;
$$;

CREATE OR REPLACE FUNCTION public.restore_invoice(target_invoice_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  inv record;
  actor_staff_id uuid;
  restored_status text;
begin
  select * into inv from public.invoices where id = target_invoice_id;
  if inv is null then raise exception 'INVOICE_NOT_FOUND'; end if;
  if not public.has_permission('delete_invoice', inv.store_id) then raise exception 'NOT_AUTHORIZED'; end if;
  if inv.status != 'cancelled' then raise exception 'NOT_CANCELLED'; end if;

  select id into actor_staff_id from public.staff where user_id = auth.uid() and store_id = inv.store_id limit 1;

  restored_status := case when inv.total_amount - coalesce(inv.amount_paid, 0) <= 0.009 then 'paid' else 'unpaid' end;
  update public.invoices set status = restored_status where id = target_invoice_id;
  update customer_deposits set status = 'active', refunded_at = null where source_invoice_id = target_invoice_id and status = 'refunded';

  if inv.type = 'sale' then
    update public.pieces set status = 'sold'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null and returned_item_id is null);
    update public.pieces set status = 'available'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null and returned_item_id is not null);
  elsif inv.type in ('buyTrader', 'buyRetail') then
    update public.pieces set status = 'available'
    where id in (select piece_id from public.invoice_items where invoice_id = target_invoice_id and piece_id is not null);
  end if;

  insert into public.cash_movements (store_id, box, direction, amount, currency, fx_amount, fx_currency, description, created_by, invoice_id)
  select store_id, box, direction, amount, currency, fx_amount, fx_currency, 'استعادة فاتورة ' || inv.invoice_number, actor_staff_id, target_invoice_id
  from public.cash_movements where invoice_id = target_invoice_id
    and coalesce(description, '') not like 'إلغاء فاتورة%' and coalesce(description, '') not like 'استعادة فاتورة%';

  insert into public.customer_debts (store_id, customer_id, invoice_id, movement_type, cash_amount, gold_grams_24k, notes, created_by)
  select store_id, customer_id, invoice_id, movement_type, cash_amount, gold_grams_24k, 'استعادة فاتورة ' || inv.invoice_number, actor_staff_id
  from public.customer_debts where invoice_id = target_invoice_id
    and coalesce(notes, '') not like 'إلغاء فاتورة%' and coalesce(notes, '') not like 'استعادة فاتورة%';

  insert into public.trader_movements (store_id, trader_id, invoice_id, movement_type, weight_grams, karat, gold_24k_equivalent, fab_fee_amount, notes)
  select store_id, trader_id, invoice_id, movement_type, weight_grams, karat, gold_24k_equivalent, fab_fee_amount, 'استعادة فاتورة ' || inv.invoice_number
  from public.trader_movements where invoice_id = target_invoice_id
    and coalesce(notes, '') not like 'إلغاء فاتورة%' and coalesce(notes, '') not like 'استعادة فاتورة%';
end;
$$;
