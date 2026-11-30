-- «وسيط بيع كسر»: the seller may close at a 24k gram price (or a bourse ounce price) of his own for
-- this sale only (بشار 2026-11-30). Same function as 20261130190000 plus p_price24; prices stay as they are.
drop function if exists public.sell_scrap_party(uuid, numeric, text, text);

create or replace function public.sell_scrap_party(p_party uuid, p_received numeric, p_method text default 'cash', p_notes text default null, p_price24 numeric default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare pt record; me uuid; vid uuid; num text; b record; g24 numeric := 0; mk numeric := 0; p24 numeric; cur text;
        rec numeric := round(coalesce(p_received, 0), 2); prog numeric; nid uuid; meth text := coalesce(p_method, 'cash');
begin
  select * into pt from stock_parties where id = p_party;
  if pt.id is null or pt.kind <> 'scrap_sale' then raise exception 'وسيط بيع الكسر غير موجود'; end if;
  if not has_permission('stock_transfers', pt.store_id) then raise exception 'ليس لديك صلاحية إخراج/إدخال البضاعة' using errcode = '42501'; end if;
  if not (rec > 0) or rec > 100000000 then raise exception 'أدخل المبلغ المقبوض'; end if;
  if meth not in ('cash', 'none') then raise exception 'طريقة القبض غير صحيحة'; end if;
  if nullif(trim(p_notes), '') is null then raise exception 'اكتب لمن بِيع الكسر في الملاحظات'; end if;
  if exists (select 1 from stock_voucher_lines where party_id = p_party and piece_id is not null) then
    raise exception 'لدى هذا الوسيط قطع — وسيط بيع الكسر للكسر فقط';
  end if;
  select id into me from staff where user_id = auth.uid() and store_id = pt.store_id limit 1;
  select upper(coalesce(currency, 'AED')) into cur from stores where id = pt.store_id for update;
  select price_per_gram into p24 from gold_prices where store_id = pt.store_id and karat = 24;
  if p_price24 is not null then
    if not (p_price24 > 0) or (p24 > 0 and (p_price24 > p24 * 3 or p_price24 < p24 / 3)) then raise exception 'سعر غرام 24 غير منطقي'; end if;
    p24 := round(p_price24, 4);
  end if;
  if not (p24 > 0) then raise exception 'سعر الذهب عيار 24 غير محدد'; end if;
  select coalesce(sum(acc * karat / 24.0), 0), coalesce(sum(making), 0) into g24, mk from gm_party_balance(p_party);
  if not (g24 > 0.0005) then raise exception 'لا يوجد كسر لدى هذا الوسيط'; end if;
  prog := round(g24 * p24 + mk, 2);

  num := 'IN-' || lpad((select count(*) + 1 from stock_vouchers where store_id = pt.store_id and direction = 'in')::text, 5, '0');
  insert into stock_vouchers (store_id, party_id, direction, voucher_number, notes, created_by)
    values (pt.store_id, pt.id, 'in', num, 'بيع كسر — ' || trim(p_notes), me)
    returning id into vid;
  for b in select * from gm_party_balance(p_party) loop
    if abs(b.acc) < 0.0005 and abs(b.gross) < 0.0005 and abs(b.making) < 0.005 then continue; end if;
    insert into stock_voucher_lines (voucher_id, store_id, party_id, direction, piece_id, barcode, karat,
        weight_grams, accounting_weight_grams, fab_per_gram, cost_value)
      values (vid, pt.store_id, pt.id, 'in', null, 'بيع كسر', b.karat, b.gross, b.acc,
        case when abs(b.acc) >= 0.0005 then b.making / b.acc else 0 end, 0);
  end loop;

  if meth = 'cash' then
    insert into daily_cash_log (store_id, operation_type, direction, amount, currency, notes, created_by)
      values (pt.store_id, 'بيع كسر', 'in', rec, cur, trim(p_notes) || ' — سند ' || num, me);
  end if;

  insert into gold_loss_log (store_id, kind, party_id, voucher_id, karat, grams, grams_24k, gold_price_per_gram,
      making_amount, value, received_amount, cash_method, notes, created_by)
    values (pt.store_id, 'scrap_sale', pt.id, vid, 24, round(g24, 3), round(g24, 3), p24,
      round(mk, 2), prog - rec, rec, meth, trim(p_notes), me)
    returning id into nid;
  return jsonb_build_object('id', nid, 'voucher', num, 'voucher_id', vid, 'gold_24k', round(g24, 3), 'program', prog, 'received', rec, 'profit', rec - prog);
end $$;

grant execute on function public.sell_scrap_party(uuid, numeric, text, text, numeric) to authenticated;
