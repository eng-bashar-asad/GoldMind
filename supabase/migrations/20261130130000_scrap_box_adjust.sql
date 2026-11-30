-- «تسوية وزن الصندوق» (بشار 2026-11-30): set a «كسر NN» box to the weight on the scale.
-- Only the scrap batches' remaining weight changes (a shortage comes off the oldest batches first,
-- a surplus goes on the newest); no trader, invoice, purchase, daily-box or cash rows. The statement
-- gets one line with a note. Only the owner or staff with the new permission «adjust_scrap_box».
-- Target-based: calling it twice with the same weight changes nothing the second time.
create or replace function public.adjust_scrap_box(p_store uuid, p_box text, p_weight numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare cur numeric; diff numeric; take numeric; l record; v_note text;
begin
  if not has_permission('adjust_scrap_box', p_store) then
    raise exception 'ليس لديك صلاحية تسوية وزن صندوق الكسر' using errcode = '42501';
  end if;
  if p_box is null or p_box !~ '^كسر [0-9]{1,2}$' then raise exception 'صندوق كسر غير معروف'; end if;
  if p_weight is null or p_weight < 0 or p_weight > 1000000 then raise exception 'الوزن غير صحيح'; end if;
  perform pg_advisory_xact_lock(hashtext('scrapbox:' || p_store || ':' || p_box));
  select coalesce(sum(weight_grams_remaining), 0) into cur from gold_stock_lots where store_id = p_store and box_name = p_box;
  diff := round(p_weight - cur, 3);
  if abs(diff) < 0.0005 then return jsonb_build_object('before', round(cur, 3), 'after', round(cur, 3), 'diff', 0); end if;
  if diff < 0 then
    for l in select id, weight_grams_remaining from gold_stock_lots
              where store_id = p_store and box_name = p_box and weight_grams_remaining > 0 order by created_at for update loop
      exit when diff >= -0.0005;
      take := least(l.weight_grams_remaining, -diff);
      update gold_stock_lots set weight_grams_remaining = round(weight_grams_remaining - take, 3) where id = l.id;
      diff := round(diff + take, 3);
    end loop;
  else
    update gold_stock_lots set weight_grams_remaining = round(weight_grams_remaining + diff, 3), weight_grams_total = round(weight_grams_total + diff, 3)
     where id = (select id from gold_stock_lots where store_id = p_store and box_name = p_box order by created_at desc limit 1);
    if not found then raise exception 'لا توجد دفعات في هذا الصندوق لإضافة الوزن إليها'; end if;
  end if;
  v_note := 'تسوية وزن الصندوق على الوزن الفعلي ' || round(p_weight, 3) || ' غ' || coalesce(' — ' || nullif(trim(p_note), ''), '');
  update scrap_box_log set note = v_note
   where store_id = p_store and box_name = p_box and created_at = now() and scrap_box_log.note is null;
  return jsonb_build_object('before', round(cur, 3), 'after', round(p_weight, 3), 'diff', round(p_weight - cur, 3));
end $$;
revoke all on function public.adjust_scrap_box(uuid, text, numeric, text) from public, anon;
grant execute on function public.adjust_scrap_box(uuid, text, numeric, text) to authenticated;
