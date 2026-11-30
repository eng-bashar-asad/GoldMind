-- بشار 2026-11-30: OUT-00015 (كسر 21 112.28 g + كسر 18 242.97 g) went to «وسيط تعديل» by mistake.
-- Move that voucher to a new party «وسيط بيع كسر» (kind scrap_sale) so «تسكير بيع الكسر» shows for it.
-- Nothing else changes: the scrap boxes, the weights and the voucher number stay as they are. Run once.
do $$
declare
  v_store uuid := 'a15f496a-a4b5-4388-b304-5397eaeeda1b';
  v_old   uuid := '82c69625-a76b-4601-aa3c-7b6c6818aee6';
  v_vid uuid; v_new uuid;
begin
  select id into v_vid from stock_vouchers where store_id = v_store and voucher_number = 'OUT-00015' and party_id = v_old and direction = 'out';
  if v_vid is null then raise exception 'OUT-00015 is not on «وسيط تعديل» any more — nothing to do'; end if;
  if exists (select 1 from stock_voucher_lines where voucher_id = v_vid and piece_id is not null) then
    raise exception 'OUT-00015 has pieces — not moved';
  end if;
  select id into v_new from stock_parties where store_id = v_store and kind = 'scrap_sale' order by created_at limit 1;
  if v_new is null then
    insert into stock_parties (store_id, name, kind) values (v_store, 'وسيط بيع كسر', 'scrap_sale') returning id into v_new;
  end if;
  update stock_vouchers set party_id = v_new where id = v_vid;
  update stock_voucher_lines set party_id = v_new where voucher_id = v_vid;
end $$;

-- check: «وسيط بيع كسر» now holds the scrap, «وسيط تعديل» is back to zero
select p.name, b.karat, b.gross, b.acc
  from stock_parties p cross join lateral gm_party_balance(p.id) b
 where p.store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and p.kind in ('scrap_sale', 'intermediary')
   and (abs(b.gross) > 0.0005 or abs(b.acc) > 0.0005);
