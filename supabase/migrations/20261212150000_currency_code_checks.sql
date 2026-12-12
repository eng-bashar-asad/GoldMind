-- Security scan of 2026-12-12 (cash pages, F1/F2): every currency column holds a 3-letter code only, so no page
-- can be handed markup through a direct API write. All stored values were codes when this was added.

alter table public.cash_movements drop constraint if exists cash_movements_currency_code;
alter table public.cash_movements add constraint cash_movements_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.cash_movements drop constraint if exists cash_movements_fx_currency_code;
alter table public.cash_movements add constraint cash_movements_fx_currency_code check (fx_currency is null or fx_currency ~ '^([A-Za-z]{3})?$');
alter table public.customer_debts drop constraint if exists customer_debts_currency_code;
alter table public.customer_debts add constraint customer_debts_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.customer_deposits drop constraint if exists customer_deposits_currency_code;
alter table public.customer_deposits add constraint customer_deposits_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.daily_cash_log drop constraint if exists daily_cash_log_currency_code;
alter table public.daily_cash_log add constraint daily_cash_log_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.expense_entries drop constraint if exists expense_entries_fx_currency_code;
alter table public.expense_entries add constraint expense_entries_fx_currency_code check (fx_currency is null or fx_currency ~ '^([A-Za-z]{3})?$');
alter table public.gl_entries drop constraint if exists gl_entries_currency_code;
alter table public.gl_entries add constraint gl_entries_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.invoices drop constraint if exists invoices_currency_code;
alter table public.invoices add constraint invoices_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.plans drop constraint if exists plans_currency_code;
alter table public.plans add constraint plans_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.stores drop constraint if exists stores_currency_code;
alter table public.stores add constraint stores_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
alter table public.stores drop constraint if exists stores_secondary_currency_code;
alter table public.stores add constraint stores_secondary_currency_code check (secondary_currency is null or secondary_currency ~ '^([A-Za-z]{3})?$');
alter table public.subscriptions drop constraint if exists subscriptions_branch_due_currency_code;
alter table public.subscriptions add constraint subscriptions_branch_due_currency_code check (branch_due_currency is null or branch_due_currency ~ '^([A-Za-z]{3})?$');
alter table public.trader_movements drop constraint if exists trader_movements_currency_code;
alter table public.trader_movements add constraint trader_movements_currency_code check (currency is null or currency ~ '^([A-Za-z]{3})?$');
