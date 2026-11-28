-- Same leftover «بالدين / باقي على» rows as INV-2026-000160, on four older invoices whose debt was
-- removed or reduced by editing the invoice (not by a later payment). Daily box display only:
-- each pair is +X / −X, so no balance changes. Run the whole file once in the SQL editor.
-- محل: Ahmad Al Khayat Jewellery (a15f496a…)

-- INV-2026-000087 (04/11): edit removed the 7,300 debt the same day → no debt rows
delete from daily_cash_log where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b'
  and link_group = (select 'debt_' || substr(replace(id::text, '-', ''), 1, 12) from invoices where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and invoice_number = 'INV-2026-000087');
-- INV-2026-000116 (14/11): edit removed the 8,170 debt the same day → no debt rows
delete from daily_cash_log where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b'
  and link_group = (select 'debt_' || substr(replace(id::text, '-', ''), 1, 12) from invoices where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and invoice_number = 'INV-2026-000116');
-- INV-2026-000147 (23/11): the 2,500 debt was replaced on 24/11 by editing it to 1,600 paid in cash → no debt rows on 23/11
delete from daily_cash_log where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b'
  and link_group = (select 'debt_' || substr(replace(id::text, '-', ''), 1, 12) from invoices where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and invoice_number = 'INV-2026-000147');
-- INV-2026-000100 (09/11): an edit took 30 off the 2,730 debt → the sale day shows 2,700 on debt
-- (the 2,700 paid on 10/11 is a real payment and stays on its own day)
update daily_cash_log set amount = 2700 where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and amount = 2730
  and link_group = (select 'debt_' || substr(replace(id::text, '-', ''), 1, 12) from invoices where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and invoice_number = 'INV-2026-000100');

-- the sale rows of 087 / 116 read as plain sales again
update daily_cash_log set notes = i.invoice_number
  from invoices i
 where i.store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and i.invoice_number in ('INV-2026-000087', 'INV-2026-000116')
   and daily_cash_log.store_id = i.store_id and daily_cash_log.notes like 'تحصيل جزئي %'
   and daily_cash_log.cash_movement_id in (select id from cash_movements where invoice_id = i.id);

-- check: only INV-2026-000100 keeps debt rows (2,700 each)
select i.invoice_number, l.direction, l.amount, l.notes from daily_cash_log l
  join invoices i on l.link_group = 'debt_' || substr(replace(i.id::text, '-', ''), 1, 12)
 where i.store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and i.invoice_number in ('INV-2026-000087', 'INV-2026-000100', 'INV-2026-000116', 'INV-2026-000147');
