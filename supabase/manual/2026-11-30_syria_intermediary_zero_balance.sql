-- بشار 2026-11-30: zero the old balance left with «وسيط تعديل» (Ahmad Al Khayat Jewellery, Syria)
-- WITHOUT counting it as gold loss/gain: no gold_loss_log row, so profit, cash, traders,
-- scrap boxes and stock are untouched. Only one IN voucher «تصفير رصيد سابق» appears in this
-- intermediary's voucher list (its lines carry no piece). Run once.
do $$
declare
  v_store uuid := 'a15f496a-a4b5-4388-b304-5397eaeeda1b';
  v_party uuid := '82c69625-a76b-4601-aa3c-7b6c6818aee6';
  vid uuid; b record; nid uuid; first_line uuid; extra numeric := 0;
begin
  if not exists (select 1 from stock_parties where id = v_party and store_id = v_store and kind = 'intermediary') then
    raise exception 'intermediary not found';
  end if;
  if not exists (select 1 from gm_party_balance(v_party) where abs(acc) > 0.0005 or abs(gross) > 0.0005 or abs(making) > 0.005) then
    raise exception 'balance is already zero — nothing to do';
  end if;
  perform 1 from stores where id = v_store for update;
  insert into stock_vouchers (store_id, party_id, direction, voucher_number, notes)
    values (v_store, v_party, 'in',
      'IN-' || lpad((select count(*) + 1 from stock_vouchers where store_id = v_store and direction = 'in')::text, 5, '0'),
      'تصفير رصيد سابق لوسيط التعديل (بدون أثر على الربح)')
    returning id into vid;
  for b in select * from gm_party_balance(v_party) loop
    if abs(b.acc) < 0.0005 then extra := extra + b.making; if abs(b.gross) < 0.0005 then continue; end if; end if;
    insert into stock_voucher_lines (voucher_id, store_id, party_id, direction, piece_id, barcode, karat,
        weight_grams, accounting_weight_grams, fab_per_gram, cost_value)
      values (vid, v_store, v_party, 'in', null, 'تصفير رصيد', b.karat, b.gross, b.acc,
        case when abs(b.acc) >= 0.0005 then b.making / b.acc else 0 end, 0)
      returning id into nid;
    if first_line is null and abs(b.acc) >= 0.0005 then first_line := nid; end if;
  end loop;
  if abs(extra) > 0.005 then
    if first_line is null then
      insert into stock_voucher_lines (voucher_id, store_id, party_id, direction, piece_id, barcode, karat, weight_grams, accounting_weight_grams, fab_per_gram, cost_value)
        values (vid, v_store, v_party, 'in', null, 'تصفير رصيد', 24, 0, 1, extra, 0),
               (vid, v_store, v_party, 'out', null, 'تصفير رصيد', 24, 0, 1, 0, 0);
    else
      update stock_voucher_lines set fab_per_gram = fab_per_gram + extra / accounting_weight_grams where id = first_line;
    end if;
  end if;
end $$;

-- check: should return no rows
select * from gm_party_balance('82c69625-a76b-4601-aa3c-7b6c6818aee6')
 where abs(acc) > 0.0005 or abs(gross) > 0.0005 or abs(making) > 0.005;
