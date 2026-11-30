-- شركة أحمد الخياط — سوريا (USD): ضبط صندوق «كسر 21» على الوزن الفعلي 112.28 غ (بشار 2026-11-30)
-- يغيّر فقط المتبقي في دفعات الكسر. لا يلمس: حسابات التجار، الفواتير والأرباح، المشتريات، الصندوق اليومي، الكاش.
-- يحسب الفرق من الرصيد الحالي وقت التشغيل، فلو تشغّل مرتين ما بيغيّر شي بالمرة التانية.
do $$
declare
  sid constant uuid := 'a15f496a-a4b5-4388-b304-5397eaeeda1b';
  target constant numeric := 112.28;
  cur numeric; diff numeric; take numeric; l record;
begin
  select coalesce(sum(weight_grams_remaining), 0) into cur from gold_stock_lots where store_id = sid and box_name = 'كسر 21';
  diff := round(target - cur, 3);
  raise notice 'الرصيد الحالي % غ — الفرق % غ', cur, diff;
  if abs(diff) < 0.0005 then return; end if;
  if diff < 0 then
    -- النقص يُخصم من أقدم دفعات الكسر أولاً
    for l in select id, weight_grams_remaining from gold_stock_lots
              where store_id = sid and box_name = 'كسر 21' and weight_grams_remaining > 0 order by created_at for update loop
      exit when diff >= -0.0005;
      take := least(l.weight_grams_remaining, -diff);
      update gold_stock_lots set weight_grams_remaining = round(weight_grams_remaining - take, 3) where id = l.id;
      diff := round(diff + take, 3);
    end loop;
  else
    -- الزيادة تُضاف لأحدث دفعة
    update gold_stock_lots set weight_grams_remaining = round(weight_grams_remaining + diff, 3), weight_grams_total = round(weight_grams_total + diff, 3)
     where id = (select id from gold_stock_lots where store_id = sid and box_name = 'كسر 21' order by created_at desc limit 1);
  end if;
  -- سطر واضح بكشف الصندوق بدل «إخراج من الصندوق» بدون شرح
  update scrap_box_log set note = 'تسوية وزن الصندوق على الوزن الفعلي ' || target || ' غ'
   where store_id = sid and box_name = 'كسر 21' and created_at = now() and note is null; -- now() = this run's start time, the log rows' time
end $$;

-- للتأكد بعد التشغيل (لازم يطلع 112.280):
select round(sum(weight_grams_remaining), 3) as "رصيد كسر 21" from gold_stock_lots
 where store_id = 'a15f496a-a4b5-4388-b304-5397eaeeda1b' and box_name = 'كسر 21';
