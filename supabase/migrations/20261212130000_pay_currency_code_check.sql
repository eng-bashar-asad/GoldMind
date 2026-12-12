-- Security scan of 2026-12-12 (sales pages, F7): the payment currency of an invoice is a 3-letter code only,
-- never markup a direct API write could slip into the edit page. (No invoice used it at the time.)
alter table public.invoices drop constraint if exists invoices_pay_currency_code;
alter table public.invoices add constraint invoices_pay_currency_code
  check (pay_currency is null or pay_currency ~ '^[A-Z]{3}$');
