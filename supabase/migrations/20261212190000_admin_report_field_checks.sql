-- Security scan of 2026-12-12 (admin / report pages): fields the reports draw into HTML may only hold what the
-- app writes, so a direct API write can't carry markup. All stored values passed when added.
alter table public.invoices drop constraint if exists invoices_payment_method_word;
alter table public.invoices add constraint invoices_payment_method_word check (payment_method is null or payment_method ~ '^[A-Za-z_]{1,30}$');
alter table public.invoices drop constraint if exists invoices_type_word;
alter table public.invoices add constraint invoices_type_word check (type ~ '^[A-Za-z_]{1,30}$');
alter table public.invoices drop constraint if exists invoices_number_plain;
alter table public.invoices add constraint invoices_number_plain check (invoice_number is null or invoice_number !~ '[<>"''`]');
alter table public.expense_categories drop constraint if exists expense_categories_name_plain;
alter table public.expense_categories add constraint expense_categories_name_plain check (name !~ '[<>"`]');
alter table public.store_invites drop constraint if exists store_invites_email_plain;
alter table public.store_invites add constraint store_invites_email_plain check (email ~ '^[^\s@"''<>`]+@[^\s@"''<>`]+\.[^\s@"''<>`]+$');
alter table public.organizations drop constraint if exists organizations_logo_url_https;
alter table public.organizations add constraint organizations_logo_url_https check (logo_url is null or logo_url ~ '^https?://[^\s"''<>`]+$');
