-- بشار 2026-12-01: INV-2026-000167 was saved while the weight line still said «— بانتظار الباركود».
-- Only that word goes; the line, weight, price and totals stay as they are.
update invoice_items set description = 'طقم'
 where id = '730a31c7-40f3-4f86-8d8b-7fdd4cdc0b57' and description = 'طقم — بانتظار الباركود';

-- check: should return no rows
select id, description from invoice_items where description like '%بانتظار الباركود%';
