-- New yearly prices (Bashar 2026-12-04): الأساسية 3199 USD, الاحترافية 4799 USD,
-- extra staff member 200 USD/year on both. E-invoice prices stay as they are.
-- Existing companies renew at these prices (subscriptions read the price from plans).
update plans set prices = jsonb_set(jsonb_set(prices, '{USD,yearly}', '3199'::jsonb), '{USD,extra_staff_yearly}', '200'::jsonb) where key = 'basic';
update plans set prices = jsonb_set(jsonb_set(prices, '{USD,yearly}', '4799'::jsonb), '{USD,extra_staff_yearly}', '200'::jsonb) where key = 'pro';
select key, name_ar, prices->'USD'->'yearly' as yearly_usd, prices->'USD'->'extra_staff_yearly' as extra_staff_usd
from plans where key in ('basic','pro') order by sort_order;
