-- Accounting plan phase 3 — foundation (بشار 2026-12-05)
-- Chart of accounts (template every company can edit), journal entries and lines.
-- Lines carry money AND 24k gold so the trial balance shows both.
-- Books start 2027-01-01 (stores.gl_start_date). Posting rules come in the next migration;
-- nothing writes entries yet.

alter table public.stores add column if not exists gl_start_date date not null default date '2027-01-01';

create table if not exists public.gl_accounts (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores(id) on delete cascade,
  code        text not null,
  name        text not null,
  type        text not null check (type in ('asset','liability','equity','revenue','expense')),
  parent_id   uuid references public.gl_accounts(id) on delete restrict,
  system_key  text,          -- stable key the posting rules use; null = the company's own account
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (store_id, code)
);
create unique index if not exists gl_accounts_system_key_uq on public.gl_accounts (store_id, system_key) where system_key is not null;
create index if not exists gl_accounts_parent_idx on public.gl_accounts (parent_id);

create table if not exists public.gl_entries (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores(id) on delete cascade,
  entry_date   date not null,
  source_table text,           -- e.g. invoices, cash_movements; null = manual entry
  source_id    uuid,
  memo         text,
  currency     text,
  created_by   uuid references public.staff(id) on delete set null,
  created_at   timestamptz not null default now()
);
create unique index if not exists gl_entries_source_uq on public.gl_entries (source_table, source_id) where source_id is not null;
create index if not exists gl_entries_store_date_idx on public.gl_entries (store_id, entry_date);
create index if not exists gl_entries_created_by_idx on public.gl_entries (created_by);

create table if not exists public.gl_lines (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references public.gl_entries(id) on delete cascade,
  store_id    uuid not null references public.stores(id) on delete cascade,
  account_id  uuid not null references public.gl_accounts(id) on delete restrict,
  debit       numeric(18,2) not null default 0 check (debit >= 0),
  credit      numeric(18,2) not null default 0 check (credit >= 0),
  gold_24k    numeric(14,3) not null default 0,   -- + into the account, − out of it
  party_type  text check (party_type in ('customer','trader')),
  party_id    uuid,
  memo        text,
  check (debit = 0 or credit = 0)
);
create index if not exists gl_lines_entry_idx on public.gl_lines (entry_id);
create index if not exists gl_lines_account_idx on public.gl_lines (account_id);
create index if not exists gl_lines_store_idx on public.gl_lines (store_id);
create index if not exists gl_lines_party_idx on public.gl_lines (party_type, party_id) where party_id is not null;

alter table public.expense_categories add column if not exists gl_account_id uuid references public.gl_accounts(id) on delete set null;
create index if not exists expense_categories_gl_account_idx on public.expense_categories (gl_account_id);

-- Every entry must balance (checked at commit, so lines can be inserted one by one).
create or replace function public.gm_gl_entry_balanced()
returns trigger language plpgsql set search_path = public as $$
declare e uuid := coalesce(new.entry_id, old.entry_id); d numeric; c numeric;
begin
  if not exists (select 1 from public.gl_entries where id = e) then return null; end if;
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into d, c from public.gl_lines where entry_id = e;
  if d <> c then
    raise exception 'القيد غير متوازن: مدين % ≠ دائن %', d, c;
  end if;
  return null;
end $$;
drop trigger if exists gl_lines_balanced on public.gl_lines;
create constraint trigger gl_lines_balanced after insert or update or delete on public.gl_lines
  deferrable initially deferred for each row execute function public.gm_gl_entry_balanced();

-- Locked periods apply to the books too.
create or replace function public.gm_gl_period_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare sid uuid; d date;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_table_name = 'gl_entries' then
    if tg_op <> 'INSERT' and public.gm_period_locked(old.store_id, old.entry_date) then
      raise exception 'الفترة مقفلة — لا يمكن تعديل قيود بتاريخ فيها' using errcode = '42501';
    end if;
    if tg_op <> 'DELETE' and public.gm_period_locked(new.store_id, new.entry_date) then
      raise exception 'الفترة مقفلة — لا يمكن تسجيل قيود بتاريخ فيها' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists zz_period_guard on public.gl_entries;
create trigger zz_period_guard before insert or update or delete on public.gl_entries
  for each row execute function public.gm_gl_period_guard();

-- RLS: read with view_reports; accounts editable by owner / manage_accounts; entries only via server functions.
alter table public.gl_accounts enable row level security;
alter table public.gl_entries enable row level security;
alter table public.gl_lines enable row level security;
alter table public.gl_accounts force row level security;
alter table public.gl_entries force row level security;
alter table public.gl_lines force row level security;

drop policy if exists gl_accounts_select on public.gl_accounts;
create policy gl_accounts_select on public.gl_accounts for select to authenticated
  using (public.is_store_member(store_id));
drop policy if exists gl_accounts_insert on public.gl_accounts;
create policy gl_accounts_insert on public.gl_accounts for insert to authenticated
  with check (public.has_permission('manage_accounts', store_id) and system_key is null);
drop policy if exists gl_accounts_update on public.gl_accounts;
create policy gl_accounts_update on public.gl_accounts for update to authenticated
  using (public.has_permission('manage_accounts', store_id))
  with check (public.has_permission('manage_accounts', store_id));
drop policy if exists gl_accounts_delete on public.gl_accounts;
create policy gl_accounts_delete on public.gl_accounts for delete to authenticated
  using (public.has_permission('manage_accounts', store_id) and system_key is null
         and not exists (select 1 from public.gl_lines l where l.account_id = gl_accounts.id));

drop policy if exists gl_entries_select on public.gl_entries;
create policy gl_entries_select on public.gl_entries for select to authenticated
  using (public.has_permission('view_reports', store_id));
drop policy if exists gl_lines_select on public.gl_lines;
create policy gl_lines_select on public.gl_lines for select to authenticated
  using (public.has_permission('view_reports', store_id));

-- A system account keeps its key and type: the posting rules depend on them.
create or replace function public.gm_gl_account_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.system_key is not null and (new.system_key is distinct from old.system_key or new.type <> old.type) then
    raise exception 'هذا حساب أساسي يستخدمه البرنامج — يمكن تغيير اسمه ورقمه فقط';
  end if;
  if new.system_key is null and old.system_key is null and new.type <> old.type
     and exists (select 1 from public.gl_lines where account_id = old.id) then
    raise exception 'لا يمكن تغيير نوع حساب عليه قيود';
  end if;
  return new;
end $$;
drop trigger if exists gl_accounts_guard on public.gl_accounts;
create trigger gl_accounts_guard before update on public.gl_accounts
  for each row execute function public.gm_gl_account_guard();

-- Audit trail for account changes and entries.
drop trigger if exists audit_row on public.gl_accounts;
drop trigger if exists audit_row_del on public.gl_accounts;
create trigger audit_row after insert or update on public.gl_accounts for each row execute function public.log_audit_event();
create trigger audit_row_del after delete on public.gl_accounts for each row execute function public.log_audit_event();

-- The gold-shop template. Idempotent: adds only the system accounts a company is missing.
create or replace function public.gm_seed_gl_accounts(p_store uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  parent uuid;
begin
  for r in select * from (values
    -- code, name, type, system_key, parent code
    ('1',    'الأصول',                         'asset',     'grp_assets',        null),
    ('1100', 'الصندوق النقدي',                 'asset',     'cash_main',         '1'),
    ('1110', 'البنك والفيزا والتحويلات',        'asset',     'bank',              '1'),
    ('1200', 'ذمم الزبائن',                    'asset',     'customers',         '1'),
    ('1210', 'حسابات التجار',                  'asset',     'traders',           '1'),
    ('1300', 'مخزون القطع الذهبية',            'asset',     'inventory_pieces',  '1'),
    ('1310', 'مخزون الذهب بالوزن وصناديق الكسر','asset',     'inventory_scrap',   '1'),
    ('1320', 'مخزون الألماس',                  'asset',     'inventory_diamonds','1'),
    ('1330', 'وسيط التعديل',                   'asset',     'modification_wip',  '1'),
    ('1400', 'ضريبة القيمة المضافة — مدخلات',  'asset',     'vat_in',            '1'),
    ('2',    'الخصوم',                         'liability', 'grp_liabilities',   null),
    ('2100', 'عربون الزبائن',                  'liability', 'customer_deposits', '2'),
    ('2200', 'ضريبة القيمة المضافة — مخرجات',  'liability', 'vat_out',           '2'),
    ('3',    'حقوق الملكية',                   'equity',    'grp_equity',        null),
    ('3100', 'رأس المال',                      'equity',    'capital',           '3'),
    ('3200', 'الأرصدة الافتتاحية',             'equity',    'opening_balance',   '3'),
    ('3300', 'مسحوبات المالك',                 'equity',    'drawings',          '3'),
    ('4',    'الإيرادات',                      'revenue',   'grp_revenue',       null),
    ('4100', 'مبيعات الذهب والمجوهرات',        'revenue',   'sales',             '4'),
    ('4110', 'مرتجعات المبيعات',               'revenue',   'sales_returns',     '4'),
    ('4200', 'ربح شراء الكسر',                 'revenue',   'scrap_gain',        '4'),
    ('4300', 'ربح المصنعية من التجار',         'revenue',   'trader_making_gain','4'),
    ('4400', 'فروقات الذهب والتسكير',          'revenue',   'gold_diff_gain',    '4'),
    ('4500', 'خصومات مكتسبة',                  'revenue',   'discount_gain',     '4'),
    ('5',    'المصاريف',                       'expense',   'grp_expenses',      null),
    ('5100', 'تكلفة البضاعة المباعة',          'expense',   'cogs',              '5'),
    ('5200', 'خياس الذهب',                     'expense',   'gold_loss',         '5'),
    ('5300', 'خصومات ممنوحة',                  'expense',   'discount_given',    '5'),
    ('5400', 'الرواتب',                        'expense',   'payroll',           '5'),
    ('5500', 'تصاليح ذهب',                     'expense',   'repairs_gold',      '5'),
    ('5600', 'هدايا من المخزون',               'expense',   'gifts',             '5'),
    ('5900', 'مصاريف عامة',                    'expense',   'expenses',          '5')
  ) as t(code, name, type, system_key, parent_code) loop
    if exists (select 1 from public.gl_accounts where store_id = p_store and system_key = r.system_key) then
      continue;
    end if;
    select id into parent from public.gl_accounts
     where store_id = p_store and system_key = case r.parent_code
       when '1' then 'grp_assets' when '2' then 'grp_liabilities' when '3' then 'grp_equity'
       when '4' then 'grp_revenue' when '5' then 'grp_expenses' end;
    insert into public.gl_accounts (store_id, code, name, type, system_key, parent_id)
    values (p_store, r.code, r.name, r.type, r.system_key, parent)
    on conflict (store_id, code) do nothing;   -- the company already used that number for its own account
  end loop;
end $$;
revoke all on function public.gm_seed_gl_accounts(uuid) from public, anon, authenticated;

-- New companies get the template; existing ones get it now.
create or replace function public.gm_store_seed_gl()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.gm_seed_gl_accounts(new.id);
  return new;
end $$;
drop trigger if exists trg_store_seed_gl on public.stores;
create trigger trg_store_seed_gl after insert on public.stores
  for each row execute function public.gm_store_seed_gl();

do $$
declare s uuid;
begin
  for s in select id from public.stores loop
    perform public.gm_seed_gl_accounts(s);
  end loop;
end $$;
