-- «مجوهرات بيسان» (demo company) gets a fresh business day every night (بشار 2026-11-30):
-- at 02:30 Dubai, before the 03:00 app build, bisan_demo_daily() records the day that just ended
-- through the real RPCs (same as supabase/demo/*.sql) and dates each event inside 10:00–21:30:
--   gold price moves a little · 3–6 sales · often a scrap purchase from a customer · a small expense
--   · when fewer than 25 pieces are left, a new delivery from one of the demo traders.
-- It only ever touches the demo store below; nobody can call it from the app (cron / SQL editor only).

create or replace function public.gm_demo_shift(sid uuid, ts timestamptz)
returns void language plpgsql security definer set search_path to 'public' as $$
declare t text;
begin
  foreach t in array array['cash_movements','customer_debts','daily_cash_log','piece_movements','trader_movements'] loop
    execute format('update public.%I set created_at=$1, entered_at=$1 where store_id=$2 and created_at=now()', t) using ts, sid;
  end loop;
  foreach t in array array['customer_deposits','customers','customer_phones','expense_entries','gold_stock_lots','invoices','pieces','stock_vouchers','stock_parties','traders','piece_intake_batches','piece_lot_draws','trader_scrap_draws','audit_log'] loop
    begin
      execute format('update public.%I set created_at=$1 where store_id=$2 and created_at=now()', t) using ts, sid;
    exception when undefined_column or undefined_table then null;
    end;
  end loop;
  update public.gold_prices set updated_at = ts where store_id = sid and updated_at = now();
end $$;

create or replace function public.bisan_demo_daily()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  S constant uuid := '481681c1-bbd2-4d3f-98a7-0362ac0da632';   -- مجوهرات بيسان
  U constant uuid := '92164ef6-df33-43d1-a5a7-d66199974ec5';   -- its owner
  day date := (now() at time zone 'Asia/Dubai')::date - 1;      -- the day that just ended
  minute int := 600;                                            -- 10:00, moves forward with each event
  p24 numeric; p record; cu record; pr numeric; meth text; body jsonb; tr uuid; items jsonb := '[]'::jsonb;
  n_sales int := 3 + floor(random()::numeric * 4)::int; sold int := 0; restocked int := 0; k int; w numeric; i int;
  types text[] := array['خاتم','حلق','سلسال','إسوارة','محبس','عقد'];
  boxes text[] := array['الخواتم','الحلق','السلاسل','الأساور','الخواتم','السلاسل'];
  wmin numeric[] := array[2.5, 2.2, 4, 6, 3.5, 14]; wmax numeric[] := array[6.5, 6, 11, 16, 7, 32];
  styles text[] := array['نقشة ورد','سادة لامع','مخرّم','مرصّع زركون','نقشة شامية','تصميم إيطالي','نقشة تركية','مطفي ولامع','حبات','موديل خليجي','فراشة','قلب','تاج','هلال','كلاسيك','ناعم'];
  photos text[] := array['1603561596973-8166e9e089d1','1653227907864-560dce4c252d','1783541507490-edb026e2a961','1602173574767-37ac01994b2a','1622398925373-3f91b1e275f5','1771734065116-61e16b353ded'];
  t int; descr text; done jsonb := '{}'::jsonb;
  next_at timestamptz;
begin
  if not exists (select 1 from stores where id = S) then return jsonb_build_object('skipped', 'no demo store'); end if;
  if exists (select 1 from invoices where store_id = S and (created_at at time zone 'Asia/Dubai')::date = day) then
    return jsonb_build_object('skipped', 'day already has activity', 'day', day);
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', U, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', U::text, true);

  -- 1) gold price: −0.6% … +0.8% on 24k, the other karats follow
  select price_per_gram into p24 from gold_prices where store_id = S and karat = 24;
  p24 := round(coalesce(p24, 470) * (1 + (random()::numeric * 1.4 - 0.6) / 100), 2);
  insert into gold_prices (store_id, karat, price_per_gram, mode)
    select S, kk, round(p24 * kk / 24, 2), 'manual' from unnest(array[24, 22, 21, 18]) kk
    on conflict (store_id, karat) do update set price_per_gram = excluded.price_per_gram, updated_at = now();
  perform gm_demo_shift(S, (day + time '09:30') at time zone 'Asia/Dubai');

  -- 2) new delivery when the showcase runs low
  if (select count(*) from pieces where store_id = S and status = 'available') < 25 then
    select id into tr from traders where store_id = S order by random()::numeric limit 1;
    for i in 1..10 loop
      t := 1 + floor(random()::numeric * array_length(types, 1))::int;
      k := case when random()::numeric < 0.55 then 21 else 18 end;
      w := round((wmin[t] + random()::numeric * (wmax[t] - wmin[t]))::numeric, 2);
      descr := types[t] || ' ' || styles[1 + floor(random()::numeric * array_length(styles, 1))::int] || ' ' || k || 'K · ' || to_char(day, 'MMDD') || i;
      items := items || jsonb_build_object('kind', 'piece', 'karat', k, 'weight', w, 'acc_weight', w,
        'fab_per_gram', 8 + floor(random()::numeric * 11)::int, 'description_ar', descr, 'box_name', boxes[t]);
    end loop;
    perform trader_receive_stock(tr, items, 0, 'D-' || to_char(day, 'MMDD'), 'استلام تشكيلة جديدة');
    update pieces pc set photo_url = 'https://images.unsplash.com/photo-' || photos[1 + (array_position(types, split_part(pc.description_ar, ' ', 1)) - 1) % array_length(photos, 1)] || '?w=800&q=80&fm=jpg',
           piece_type = split_part(pc.description_ar, ' ', 1)
     where pc.store_id = S and pc.created_at = now() and pc.photo_url is null;
    perform gm_demo_shift(S, (day + time '10:15') at time zone 'Asia/Dubai');
    restocked := 10; minute := 660;
  end if;

  -- 3) sales through the real sale function
  for p in select id, barcode, karat, weight_grams, description_ar from pieces
            where store_id = S and status = 'available' order by random()::numeric limit n_sales loop
    select id, name into cu from customers where store_id = S order by random()::numeric limit 1;
    pr := round(p.weight_grams * ((select price_per_gram from gold_prices where store_id = S and karat = p.karat) + case when p.karat = 18 then 42 else 34 end));
    meth := (array['cash', 'cash', 'bank', 'mixed'])[1 + floor(random()::numeric * 4)::int];
    body := jsonb_build_object('store_id', S, 'client_ref', gen_random_uuid(), 'customer_id', cu.id, 'payment_method', meth, 'confirm_low_price', true,
      'items', jsonb_build_array(jsonb_build_object('mode', 'manual', 'piece_id', p.id, 'barcode', p.barcode, 'karat', p.karat, 'weight', p.weight_grams, 'price', pr, 'description', p.description_ar)));
    if meth = 'mixed' then body := body || jsonb_build_object('cash_paid', round(pr * 0.4), 'bank_paid', pr - round(pr * 0.4)); end if;
    perform post_sale_invoice(body);
    minute := least(minute + 60 + floor(random()::numeric * 90)::int, 1290);
    perform gm_demo_shift(S, (day + make_interval(mins => minute)) at time zone 'Asia/Dubai');
    sold := sold + 1;
  end loop;

  -- 4) scrap bought from a customer (two days out of three)
  if random()::numeric < 0.67 then
    select id, name into cu from customers where store_id = S order by random()::numeric limit 1;
    k := case when random()::numeric < 0.6 then 21 else 18 end; w := round((3 + random()::numeric * 17)::numeric, 2);
    perform post_purchase_invoice(jsonb_build_object('store_id', S, 'client_ref', gen_random_uuid(), 'type', 'buyRetail', 'payment_method', 'cash',
      'customer_id', cu.id, 'counterparty_name', cu.name, 'seller_id_type', 'emirates_id', 'seller_id_number', '784-19' || (70 + floor(random()::numeric * 30))::int || '-' || (1000000 + floor(random()::numeric * 8999999))::bigint || '-' || floor(random()::numeric * 10)::int,
      'items', jsonb_build_array(jsonb_build_object('mode', 'bulk', 'karat', k, 'weight', w,
        'price', round(w * (select price_per_gram from gold_prices where store_id = S and karat = k) * (0.93 + random()::numeric * 0.04), 2),
        'description', 'كسر ' || k || ' — ' || (array['خاتم قديم', 'حلق مكسور', 'سلسال مقطوع', 'أساور قديمة'])[1 + floor(random()::numeric * 4)::int]))));
    minute := least(minute + 45, 1290);
    perform gm_demo_shift(S, (day + make_interval(mins => minute)) at time zone 'Asia/Dubai');
  end if;

  -- 5) a small expense
  if random()::numeric < 0.7 then
    perform cash_voucher(jsonb_build_object('store_id', S, 'kind', 'out', 'party', 'expense',
      'category_id', (select id from expense_categories where store_id = S and name = (array['ضيافة', 'مواصلات', 'صيانة'])[1 + floor(random()::numeric * 3)::int]),
      'amount', 40 + floor(random()::numeric * 120)::int, 'notes', (array['قهوة وتمر للزبائن', 'توصيل طلبية', 'تصليح إضاءة الفترينة', 'ضيافة'])[1 + floor(random()::numeric * 4)::int]));
    perform gm_demo_shift(S, (day + time '21:30') at time zone 'Asia/Dubai');
  end if;

  return jsonb_build_object('day', day, 'sales', sold, 'new_pieces', restocked, 'gold_24k', p24);
end $$;

revoke execute on function public.gm_demo_shift(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.bisan_demo_daily() from public, anon, authenticated;

-- every night 02:30 Dubai (22:30 UTC), half an hour before the app build
select cron.unschedule(jobid) from cron.job where jobname = 'gm-bisan-demo-daily';
select cron.schedule('gm-bisan-demo-daily', '30 22 * * *', $$select public.bisan_demo_daily()$$);
