-- Scrap box statement (بشار 2026-11-30): a deleted trader voucher's out and its return no longer show as a
-- separate «إخراج من الصندوق» lines plus a mystery «سند تاجر» with no voucher — they group and cancel.
-- Any return left alone is titled «إرجاع للصندوق — سند تاجر محذوف». Read-only function, no data changed.
CREATE OR REPLACE FUNCTION public.scrap_box_statement(p_store uuid, p_box text) RETURNS TABLE(kind text, ref_id uuid, at timestamp with time zone, grams numeric, title text, sub text, trader_id uuid, source text, karat integer, editable boolean)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  with l as (select * from scrap_box_log where store_id = p_store and box_name = p_box),
  r as (
    select l.id, l.created_at, l.grams, l.note, l.karat,
           coalesce(l.ref_kind, x.k, 'other') k, coalesce(l.ref_id, x.rid) rid
      from l left join lateral (
        select 'trader' k, d.movement_id rid from trader_scrap_draws d where d.lot_id = l.lot_id and d.created_at = l.created_at
        union all select 'piece', d.piece_id from piece_lot_draws d where d.lot_id = l.lot_id and d.created_at = l.created_at
        union all select 'trader', m.id from trader_movements m where m.store_id = p_store and coalesce(m.entered_at, m.created_at) = l.created_at
        union all select 'invoice', i.id from invoices i where i.store_id = p_store and i.created_at = l.created_at
        union all select 'transfer', b.id from branch_transfers b where (b.from_store_id = p_store or b.to_store_id = p_store)
                  and (b.created_at = l.created_at or b.received_at = l.created_at)
        -- a trader voucher deleted later: its draws are gone, but its gold came back to the same lot
        -- with that voucher's id — the out and the return group together and cancel (بشار 2026-11-30)
        union all select 'trader', b2.ref_id from scrap_box_log b2
                   where b2.store_id = p_store and b2.lot_id = l.lot_id and b2.ref_kind = 'trader' and b2.created_at > l.created_at
                     and round(b2.grams, 3) = -round(l.grams, 3)
                     and not exists (select 1 from trader_movements mm where mm.id = b2.ref_id)
        limit 1) x on l.ref_kind is null
  ),
  g as (
    select k, rid, case when rid is null then id end solo, min(created_at) at, round(sum(grams), 3) grams,
           max(note) note, max(karat) karat
      from r group by k, rid, case when rid is null then id end
    having abs(sum(grams)) > 0.0005
  )
  select g.k, g.rid,
         coalesce(case g.k when 'trader' then m.created_at when 'invoice' then i.created_at end, g.at),
         g.grams,
         case g.k
           when 'trader' then case when m.id is null then 'إرجاع للصندوق — سند تاجر محذوف' else case m.source when 'settlement' then 'تسكير ذهب من التاجر' when 'scrap_given' then 'إخراج كسر للتاجر'
                                when 'stock_received' then 'استلام من التاجر' when 'stock_given' then 'إخراج للتاجر' else 'سند تاجر' end
                              || coalesce(' ' || t.name, '') end
           when 'invoice' then case i.type when 'buyRetail' then 'شراء كسر' when 'sale' then 'بيع' when 'return' then 'مرتجع مبيعات'
                                when 'buyTrader' then 'شراء من تاجر' else 'فاتورة' end
                              || coalesce(' — ' || nullif(coalesce(c.name, i.counterparty_name), ''), '')
           when 'piece' then 'صنع قطعة ' || coalesce(p.barcode, '')
           when 'transfer' then 'تحويل بين الفروع ' || coalesce(b.transfer_number, '')
           when 'opening' then 'رصيد سابق'
           when 'lot' then 'إدخال للصندوق'
           else case when g.grams > 0 then 'إدخال للصندوق' else 'إخراج من الصندوق' end end,
         case g.k when 'trader' then coalesce(m.voucher_no, '') when 'invoice' then i.invoice_number
                  when 'piece' then p.description_ar else g.note end,
         m.trader_id, m.source, g.karat,
         (g.k = 'trader' and m.source in ('settlement', 'scrap_given', 'stock_received'))
    from g
    left join trader_movements m on g.k = 'trader' and m.id = g.rid
    left join traders t on t.id = m.trader_id
    left join invoices i on g.k = 'invoice' and i.id = g.rid
    left join customers c on c.id = i.customer_id
    left join pieces p on g.k = 'piece' and p.id = g.rid
    left join branch_transfers b on g.k = 'transfer' and b.id = g.rid;
$$;
