-- Cancelling a sale invoice = a tax credit note with its OWN serial number (بشار 2026-12-01):
--   INV-000001  1/12  sale              +1,000
--   CN-2026-000001  5/12  credit note — cancels INV-000001   −1,000
-- The invoice keeps its number and date (no gap in the sequence); the credit note carries the date of the
-- cancellation. Someone trying things out — cancel, restore, cancel again on the same day — gets ONE credit
-- note: restoring on that day voids it, cancelling again that day brings the same number back (the last
-- cancellation is what counts). A cancellation on another day gets a new number.

create table if not exists public.invoice_credit_notes (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  cn_number text not null,
  total_amount numeric not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  voided_at timestamptz
);
create unique index if not exists invoice_credit_notes_number on public.invoice_credit_notes (store_id, cn_number);
create index if not exists invoice_credit_notes_invoice on public.invoice_credit_notes (invoice_id);
alter table public.invoice_credit_notes enable row level security;
drop policy if exists invoice_credit_notes_select on public.invoice_credit_notes;
create policy invoice_credit_notes_select on public.invoice_credit_notes for select to authenticated using (is_store_member(store_id));
grant select on public.invoice_credit_notes to authenticated;

create or replace function public.gm_next_cn_number(p_store uuid, p_at timestamptz)
returns text language plpgsql security definer set search_path to 'public' as $$
declare y text := to_char(p_at at time zone 'Asia/Dubai', 'YYYY'); n int;
begin
  perform 1 from stores where id = p_store for update;
  select coalesce(max(nullif(split_part(cn_number, '-', 3), '')::int), 0) + 1 into n
    from invoice_credit_notes where store_id = p_store and cn_number like 'CN-' || y || '-%';
  return 'CN-' || y || '-' || lpad(n::text, 6, '0');
end $$;
revoke execute on function public.gm_next_cn_number(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.trg_invoice_credit_note()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me uuid; cn record; today date := (now() at time zone 'Asia/Dubai')::date;
begin
  if new.type <> 'sale' or new.status is not distinct from old.status then return new; end if;
  if new.status = 'cancelled' then
    select id into me from staff where user_id = auth.uid() and store_id = new.store_id limit 1;
    -- cancelled again on the day it was restored: the same credit note comes back, dated now
    select * into cn from invoice_credit_notes
     where invoice_id = new.id and voided_at is not null and (created_at at time zone 'Asia/Dubai')::date = today
     order by created_at desc limit 1;
    if cn.id is not null then
      update invoice_credit_notes set voided_at = null, created_at = now(), total_amount = coalesce(new.total_amount, 0), created_by = me where id = cn.id;
    elsif not exists (select 1 from invoice_credit_notes where invoice_id = new.id and voided_at is null) then
      insert into invoice_credit_notes (store_id, invoice_id, cn_number, total_amount, created_by)
        values (new.store_id, new.id, gm_next_cn_number(new.store_id, now()), coalesce(new.total_amount, 0), me);
    end if;
  elsif old.status = 'cancelled' then
    -- restored: its credit note no longer stands
    update invoice_credit_notes set voided_at = now() where invoice_id = new.id and voided_at is null;
  end if;
  return new;
end $$;

drop trigger if exists trg_invoice_credit_note on public.invoices;
create trigger trg_invoice_credit_note after update of status on public.invoices
  for each row execute function public.trg_invoice_credit_note();

-- the sale invoices already cancelled get their credit note, dated when they were cancelled
-- (the reversing cash / debt / trader row written at that moment; else the invoice date), numbered in that order
do $$
declare r record;
begin
  for r in
    select i.id, i.store_id, coalesce(i.total_amount, 0) total,
           coalesce(
             (select min(created_at) from cash_movements c where c.invoice_id = i.id and c.description like 'إلغاء فاتورة%'),
             (select min(created_at) from customer_debts d where d.invoice_id = i.id and d.notes like 'إلغاء فاتورة%'),
             (select min(created_at) from trader_movements t where t.invoice_id = i.id and t.notes like 'إلغاء فاتورة%'),
             i.created_at) at_
      from invoices i
     where i.type = 'sale' and i.status = 'cancelled'
       and not exists (select 1 from invoice_credit_notes n where n.invoice_id = i.id)
     order by 4
  loop
    insert into invoice_credit_notes (store_id, invoice_id, cn_number, total_amount, created_at)
      values (r.store_id, r.id, gm_next_cn_number(r.store_id, r.at_), r.total, r.at_);
  end loop;
end $$;

-- check: every cancelled sale has one standing credit note
select i.invoice_number, n.cn_number, n.created_at, n.total_amount
  from invoices i left join invoice_credit_notes n on n.invoice_id = i.id and n.voided_at is null
 where i.type = 'sale' and i.status = 'cancelled' order by n.created_at;
