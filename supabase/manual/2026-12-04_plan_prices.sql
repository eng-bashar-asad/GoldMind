-- New yearly prices (Bashar 2026-12-04): الأساسية 3199 USD, الاحترافية 4799 USD.
-- Only the yearly figure changes; extra-staff and e-invoice prices stay as they are.
update plans set prices = jsonb_set(prices, '{USD,yearly}', '3199'::jsonb) where key = 'basic';
update plans set prices = jsonb_set(prices, '{USD,yearly}', '4799'::jsonb) where key = 'pro';
select key, name_ar, prices->'USD'->'yearly' as yearly_usd from plans where key in ('basic','pro') order by sort_order;
