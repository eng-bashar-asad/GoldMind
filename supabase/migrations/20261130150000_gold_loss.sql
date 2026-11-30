-- خياس الذهب (بشار 2026-11-30) — design: Project doc claude/gold-loss-khayas-spec.md
-- One log of gold lost (or gained) in the work. Sign everywhere: + = loss (taken off profit), − = gain (added).
--  • sale: a piece sold below its accounting weight (loss = accounting − sold) or above its gross weight
--    (gain = sold − gross); the seller confirms; nothing shows on the customer's invoice.
--  • intermediary: month-end settlement of a modification intermediary (وسيط التعديل): the 24k gold and the
--    making left with it are a loss, what came back above what went out is a gain; settling zeroes its balance
--    with one «تسوية خياس» voucher.
-- Seeing / editing / cancelling the log: owner or the new permission «gold_loss». Non-destructive: new tables only.

create table if not exists public.gold_loss_log (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  kind text not null check (kind in ('sale', 'intermediary')),
  invoice_id uuid references public.invoices(id) on delete set null,
  invoice_item_id uuid references public.invoice_items(id) on delete set null,
  piece_id uuid references public.pieces(id) on delete set null,
  party_id uuid references public.stock_parties(id) on delete set null,
  voucher_id uuid references public.stock_vouchers(id) on delete set null,
  month date,
  karat integer not null,
  grams numeric not null,                       -- in the karat; + loss / − gain
  grams_24k numeric not null,
  gold_price_per_gram numeric not null default 0, -- price of that karat on the day it happened
  making_amount numeric not null default 0,     -- + lost making / − making gained
  value numeric not null,                       -- grams × price + making; + loss / − gain
  notes text,
  happened_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  edited_at timestamptz, edited_by uuid,
  cancelled_at timestamptz, cancelled_by uuid
);
create index if not exists gold_loss_log_store_time on public.gold_loss_log (store_id, happened_at);
create unique index if not exists gold_loss_log_one_per_item on public.gold_loss_log (invoice_item_id) where cancelled_at is null and invoice_item_id is not null;
create unique index if not exists gold_loss_log_one_per_party_month on public.gold_loss_log (party_id, month) where cancelled_at is null and kind = 'intermediary';
alter table public.gold_loss_log enable row level security;
drop policy if exists gold_loss_log_read on public.gold_loss_log;
create policy gold_loss_log_read on public.gold_loss_log for select to authenticated
  using (public.has_permission('gold_loss', store_id) or public.has_permission('view_reports', store_id));

-- «أجّل» on a month-end review: still work in progress at the intermediary
create table if not exists public.gold_loss_reviews (
  store_id uuid not null references public.stores(id) on delete cascade,
  party_id uuid not null references public.stock_parties(id) on delete cascade,
  month date not null,
  decision text not null default 'postponed' check (decision in ('postponed')),
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (party_id, month)
);
alter table public.gold_loss_reviews enable row level security;
drop policy if exists gold_loss_reviews_read on public.gold_loss_reviews;
create policy gold_loss_reviews_read on public.gold_loss_reviews for select to authenticated
  using (public.has_permission('gold_loss', store_id));

-- a sold piece: the seller said «نعم، خياس» (or «زيادة»). p_grams: + loss / − gain, in the line's karat.
-- On an edited invoice the line may already have a row: the new difference is added to it.
create or replace function public.record_sale_gold_loss(p_item uuid, p_grams numeric, p_notes text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare it record; inv record; prev record; fabpg numeric := 0; gp numeric; mk numeric := 0; me uuid; nid uuid;
begin
  select * into it from invoice_items where id = p_item;
  if it.id is null then raise exception 'سطر الفاتورة غير موجود'; end if;
  select * into inv from invoices where id = it.invoice_id;
  if inv.type <> 'sale' then raise exception 'الخياس يُسجَّل على فواتير البيع فقط'; end if;
  if not (has_permission('create_invoice', inv.store_id) or has_permission('gold_loss', inv.store_id)) then
    raise exception 'ليس لديك صلاحية' using errcode = '42501';
  end if;
  if p_grams is null or p_grams = 0 or abs(p_grams) > greatest(coalesce(it.weight_grams, 0), 1) * 2 then
    raise exception 'فرق الوزن غير صحيح';
  end if;
  if it.karat is null or it.karat < 1 or it.karat > 24 then raise exception 'عيار السطر غير معروف'; end if;
  gp := coalesce(it.gold_price_per_gram, (select price_per_gram from gold_prices where store_id = inv.store_id and karat = it.karat), 0);
  if it.piece_id is not null then select coalesce(cost_fabrication_per_gram, 0) into fabpg from pieces where id = it.piece_id; end if;
  -- the making paid on the lost grams is lost with them; a gain brings no making
  if p_grams > 0 then mk := round(p_grams * coalesce(fabpg, 0), 2); end if;
  select id into me from staff where user_id = auth.uid() and store_id = inv.store_id limit 1;
  -- the line was already re-weighed before (an edited invoice): the new difference adds to that row
  select * into prev from gold_loss_log where invoice_item_id = p_item and cancelled_at is null;
  if prev.id is not null then
    p_grams := round(prev.grams + p_grams, 3);
    update gold_loss_log set cancelled_at = now(), cancelled_by = me where id = prev.id;
    if abs(p_grams) < 0.0005 then return prev.id; end if;
    mk := case when p_grams > 0 then round(p_grams * coalesce(fabpg, 0), 2) else 0 end;
  end if;
  insert into gold_loss_log (store_id, kind, invoice_id, invoice_item_id, piece_id, karat, grams, grams_24k,
      gold_price_per_gram, making_amount, value, notes, happened_at, created_by)
    values (inv.store_id, 'sale', inv.id, it.id, it.piece_id, it.karat, round(p_grams, 3), round(p_grams * it.karat / 24.0, 3),
      gp, mk, round(p_grams * gp + mk, 2), nullif(trim(p_notes), ''), inv.created_at, me)
    returning id into nid;
  return nid;
end $$;

-- the authorised user corrects the grams (value follows at the same day's price) or the note
create or replace function public.update_gold_loss(p_id uuid, p_grams numeric, p_notes text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r record; me uuid; mk numeric;
begin
  select * into r from gold_loss_log where id = p_id;
  if r.id is null or r.cancelled_at is not null then raise exception 'الحركة غير موجودة'; end if;
  if not has_permission('gold_loss', r.store_id) then raise exception 'ليس لديك صلاحية تعديل الخياس' using errcode = '42501'; end if;
  if r.kind <> 'sale' then raise exception 'تسوية الوسيط لا تُعدَّل — ألغها وأعد التسوية'; end if;
  if p_grams is null or p_grams = 0 then raise exception 'الوزن غير صحيح'; end if;
  select id into me from staff where user_id = auth.uid() and store_id = r.store_id limit 1;
  mk := case when p_grams > 0 and r.grams > 0 then round(r.making_amount * p_grams / r.grams, 2)
             when p_grams > 0 then round(p_grams * coalesce((select cost_fabrication_per_gram from pieces where id = r.piece_id), 0), 2)
             else 0 end;
  update gold_loss_log set grams = round(p_grams, 3), grams_24k = round(p_grams * karat / 24.0, 3), making_amount = mk,
         value = round(p_grams * gold_price_per_gram + mk, 2), notes = nullif(trim(p_notes), ''), edited_at = now(), edited_by = me
   where id = p_id;
end $$;

-- cancel a row; an intermediary settlement also takes its «تسوية خياس» voucher away, so the balance comes back
create or replace function public.cancel_gold_loss(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r record; me uuid;
begin
  select * into r from gold_loss_log where id = p_id;
  if r.id is null or r.cancelled_at is not null then raise exception 'الحركة غير موجودة'; end if;
  if not has_permission('gold_loss', r.store_id) then raise exception 'ليس لديك صلاحية' using errcode = '42501'; end if;
  select id into me from staff where user_id = auth.uid() and store_id = r.store_id limit 1;
  update gold_loss_log set cancelled_at = now(), cancelled_by = me where id = p_id;
  if r.voucher_id is not null then
    delete from stock_voucher_lines where voucher_id = r.voucher_id and piece_id is null and barcode = 'تسوية خياس';
    delete from stock_vouchers v where v.id = r.voucher_id and not exists (select 1 from stock_voucher_lines l where l.voucher_id = v.id);
  end if;
end $$;

-- one modification intermediary's balance now (like a trader: out − in), per karat and in 24k
create or replace function public.gm_party_balance(p_party uuid)
returns table(karat integer, gross numeric, acc numeric, making numeric)
language sql stable security definer set search_path to 'public' as $$
  select l.karat,
         round(sum(case l.direction when 'out' then 1 else -1 end * coalesce(l.weight_grams, 0)), 3),
         round(sum(case l.direction when 'out' then 1 else -1 end * coalesce(l.accounting_weight_grams, 0)), 3),
         round(sum(case l.direction when 'out' then 1 else -1 end * coalesce(l.accounting_weight_grams, 0) * coalesce(l.fab_per_gram, 0)), 2)
    from stock_voucher_lines l where l.party_id = p_party group by l.karat
$$;
revoke all on function public.gm_party_balance(uuid) from public, anon, authenticated;

-- intermediaries with a balance still to review for p_month (the month that ended): settle or postpone
create or replace function public.gold_loss_review_due(p_store uuid, p_month date default null)
returns table(party_id uuid, name text, gold_24k numeric, making numeric, month date)
language plpgsql stable security definer set search_path to 'public' as $$
declare m date := coalesce(p_month, (date_trunc('month', (now() at time zone 'Asia/Dubai')) - interval '1 month')::date);
begin
  if not has_permission('gold_loss', p_store) then return; end if;
  return query
    select p.id, p.name, round(sum(b.acc * b.karat / 24.0), 3), round(sum(b.making), 2), m
      from stock_parties p cross join lateral gm_party_balance(p.id) b
     where p.store_id = p_store and p.kind = 'intermediary'
       and not exists (select 1 from gold_loss_log g where g.party_id = p.id and g.month = m and g.cancelled_at is null)
       and not exists (select 1 from gold_loss_reviews v where v.party_id = p.id and v.month = m)
     group by p.id, p.name
    having abs(sum(b.acc * b.karat / 24.0)) > 0.0005 or abs(sum(b.making)) > 0.005;
end $$;

-- «اعتماد»: gold/making left with the intermediary = loss, came back extra = gain; one «تسوية خياس» voucher zeroes it
create or replace function public.settle_intermediary_gold(p_party uuid, p_month date default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare pt record; me uuid; vid uuid; num text; b record; g24 numeric := 0; mk numeric := 0; p24 numeric; extra numeric := 0;
        first_line uuid; nid uuid; m date := coalesce(p_month, (date_trunc('month', (now() at time zone 'Asia/Dubai')) - interval '1 month')::date);
begin
  select * into pt from stock_parties where id = p_party;
  if pt.id is null or pt.kind <> 'intermediary' then raise exception 'الوسيط غير موجود'; end if;
  if not has_permission('gold_loss', pt.store_id) then raise exception 'ليس لديك صلاحية تسوية الخياس' using errcode = '42501'; end if;
  if exists (select 1 from gold_loss_log where party_id = p_party and month = m and cancelled_at is null) then
    raise exception 'هذا الوسيط مُسوّى لهذا الشهر';
  end if;
  select id into me from staff where user_id = auth.uid() and store_id = pt.store_id limit 1;
  perform 1 from stores where id = pt.store_id for update; -- serialize numbering
  num := 'IN-' || lpad((select count(*) + 1 from stock_vouchers where store_id = pt.store_id and direction = 'in')::text, 5, '0');
  insert into stock_vouchers (store_id, party_id, direction, voucher_number, notes, created_by)
    values (pt.store_id, pt.id, 'in', num, 'تسوية خياس آخر الشهر' || coalesce(' — ' || nullif(trim(p_notes), ''), ''), me)
    returning id into vid;
  -- one «in» line per karat with exactly what is left (gross, accounting, making): the balance becomes zero
  for b in select * from gm_party_balance(p_party) loop
    g24 := g24 + b.acc * b.karat / 24.0; mk := mk + b.making;
    if abs(b.acc) < 0.0005 then extra := extra + b.making; if abs(b.gross) < 0.0005 then continue; end if; end if;
    insert into stock_voucher_lines (voucher_id, store_id, party_id, direction, piece_id, barcode, karat,
        weight_grams, accounting_weight_grams, fab_per_gram, gold_price_per_gram, cost_value)
      values (vid, pt.store_id, pt.id, 'in', null, 'تسوية خياس', b.karat, b.gross, b.acc,
        case when abs(b.acc) >= 0.0005 then b.making / b.acc else 0 end, null, 0)
      returning id into nid;
    if first_line is null and abs(b.acc) >= 0.0005 then first_line := nid; end if;
  end loop;
  -- making left on a karat with no gold: carried on a gold line of the same voucher
  if abs(extra) > 0.005 then
    if first_line is null then
      insert into stock_voucher_lines (voucher_id, store_id, party_id, direction, piece_id, barcode, karat, weight_grams, accounting_weight_grams, fab_per_gram, cost_value)
        values (vid, pt.store_id, pt.id, 'in', null, 'تسوية خياس', 24, 0, 1, extra, 0),
               (vid, pt.store_id, pt.id, 'out', null, 'تسوية خياس', 24, 0, 1, 0, 0);
    else
      update stock_voucher_lines set fab_per_gram = fab_per_gram + extra / accounting_weight_grams where id = first_line;
    end if;
  end if;
  if abs(g24) < 0.0005 and abs(mk) < 0.005 then raise exception 'لا يوجد رصيد لدى هذا الوسيط'; end if;
  select price_per_gram into p24 from gold_prices where store_id = pt.store_id and karat = 24;
  insert into gold_loss_log (store_id, kind, party_id, voucher_id, month, karat, grams, grams_24k, gold_price_per_gram,
      making_amount, value, notes, happened_at, created_by)
    values (pt.store_id, 'intermediary', pt.id, vid, m, 24, round(g24, 3), round(g24, 3), coalesce(p24, 0),
      round(mk, 2), round(g24 * coalesce(p24, 0) + mk, 2), nullif(trim(p_notes), ''),
      least(now(), ((m + interval '1 month') at time zone 'Asia/Dubai') - interval '1 second'), me)
    returning id into nid;
  return jsonb_build_object('id', nid, 'voucher', num, 'gold_24k', round(g24, 3), 'making', round(mk, 2), 'value', round(g24 * coalesce(p24, 0) + mk, 2));
end $$;

-- «أجّل»: the balance is still work in progress; asked again next month
create or replace function public.postpone_intermediary_review(p_party uuid, p_month date default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare pt record; m date := coalesce(p_month, (date_trunc('month', (now() at time zone 'Asia/Dubai')) - interval '1 month')::date);
begin
  select * into pt from stock_parties where id = p_party;
  if pt.id is null then raise exception 'الوسيط غير موجود'; end if;
  if not has_permission('gold_loss', pt.store_id) then raise exception 'ليس لديك صلاحية' using errcode = '42501'; end if;
  insert into gold_loss_reviews (store_id, party_id, month, created_by)
    values (pt.store_id, pt.id, m, (select id from staff where user_id = auth.uid() and store_id = pt.store_id limit 1))
    on conflict (party_id, month) do nothing;
end $$;

revoke all on function public.record_sale_gold_loss(uuid, numeric, text) from public, anon;
revoke all on function public.update_gold_loss(uuid, numeric, text) from public, anon;
revoke all on function public.cancel_gold_loss(uuid) from public, anon;
revoke all on function public.gold_loss_review_due(uuid, date) from public, anon;
revoke all on function public.settle_intermediary_gold(uuid, date, text) from public, anon;
revoke all on function public.postpone_intermediary_review(uuid, date) from public, anon;
grant execute on function public.record_sale_gold_loss(uuid, numeric, text) to authenticated;
grant execute on function public.update_gold_loss(uuid, numeric, text) to authenticated;
grant execute on function public.cancel_gold_loss(uuid) to authenticated;
grant execute on function public.gold_loss_review_due(uuid, date) to authenticated;
grant execute on function public.settle_intermediary_gold(uuid, date, text) to authenticated;
grant execute on function public.postpone_intermediary_review(uuid, date) to authenticated;
