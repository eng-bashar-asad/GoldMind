-- Company setting: show customers' birthdays on the home screen (off by default).
alter table public.stores add column if not exists birthday_alerts_enabled boolean not null default false;
