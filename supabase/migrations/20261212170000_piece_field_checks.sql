-- Security scan of 2026-12-12 (customer / stock pages): fields that pages draw into HTML may only hold
-- what the app itself writes, so a direct API write can't carry markup. All stored values passed when added.
alter table public.pieces drop constraint if exists pieces_status_word;
alter table public.pieces add constraint pieces_status_word check (status ~ '^[a-z_]{1,40}$');
alter table public.piece_movements drop constraint if exists piece_movements_event_word;
alter table public.piece_movements add constraint piece_movements_event_word check (event_type ~ '^[a-z_]{1,40}$');
alter table public.pieces drop constraint if exists pieces_photo_url_https;
alter table public.pieces add constraint pieces_photo_url_https check (photo_url is null or photo_url ~ '^https://[^\s"''<>`]+$');
