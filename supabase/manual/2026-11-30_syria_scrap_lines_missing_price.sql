-- بشار 2026-11-30: three scrap purchase lines (Ahmad Al Khayat Jewellery, Syria) have no shop gold
-- price saved, so their purchase profit was never counted. Fill each with the 18k price the shop was
-- using at that moment (the latest line saved just before it). Only gold_price_per_gram changes:
-- no weight, amount, box or cash moves. Profit added: PINV-048 +1,356.00 · PINV-001 +2,134.62 · PINV-002 +42.13
update invoice_items set gold_price_per_gram = 86.08  where id = '348ba872-41b4-43d8-ad19-b29c87e036f3' and gold_price_per_gram is null; -- PINV-2026-000048 · 75 g · 21/11 (PINV-047 three minutes earlier)
update invoice_items set gold_price_per_gram = 103.45 where id = '47a80f1e-a143-474f-9416-f4e36cef4176' and gold_price_per_gram is null; -- PINV-2026-000001 · 281.63 g · 27/09
update invoice_items set gold_price_per_gram = 100.31 where id = '3a4b7552-ad68-47fc-954e-f7874da63d32' and gold_price_per_gram is null; -- PINV-2026-000002 · 55.25 g · 30/09

-- check: should return no rows
select i.invoice_number, ii.weight_grams from invoice_items ii join invoices i on i.id = ii.invoice_id
 where i.store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and i.type = 'buyRetail' and i.status <> 'cancelled'
   and ii.gold_stock_lot_id is not null and ii.gold_price_per_gram is null;
