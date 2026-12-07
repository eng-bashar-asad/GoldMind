-- Claude Security scan (2026-12-07) fixes, round 1.

-- F1: store_invites — a client may only invite role 'staff' (owner of the store or platform admin may invite 'owner'),
-- and a non-owner may not grant permissions they do not hold (same rule as gm_staff_guard).
create or replace function public.gm_invite_guard() returns trigger
language plpgsql set search_path = public as $$
declare me record; k text;
begin
  if current_user <> 'authenticated' or auth.uid() is null or public.is_platform_admin() then return new; end if;
  select role, permissions into me from staff where user_id = auth.uid() and store_id = new.store_id and suspended_at is null;
  if new.role is distinct from 'staff' and coalesce(me.role, '') <> 'owner' then
    raise exception 'الدعوة تكون بدور موظف فقط' using errcode = '42501';
  end if;
  if coalesce(me.role, '') = 'owner' then return new; end if;
  for k in select key from jsonb_each_text(coalesce(new.permissions, '{}'::jsonb)) where value = 'true' loop
    if coalesce(me.permissions ->> k, '') <> 'true' then
      raise exception 'لا يمكنك منح صلاحية لا تملكها (%)', k using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists zz_invite_guard on public.store_invites;
create trigger zz_invite_guard before insert or update on public.store_invites
  for each row execute function public.gm_invite_guard();

-- F2: a client cannot move a store into another organization.
create or replace function public.gm_store_org_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' and new.organization_id is distinct from old.organization_id
     and not public.is_platform_admin() then
    raise exception 'لا يمكن تغيير مؤسسة الفرع من هنا' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists zz_store_org_guard on public.stores;
create trigger zz_store_org_guard before update on public.stores
  for each row execute function public.gm_store_org_guard();

-- F9: subscriptions are written only by platform-admin / payment RPCs (all SECURITY DEFINER).
drop policy if exists subscriptions_add on public.subscriptions;
drop policy if exists subscriptions_change on public.subscriptions;
drop policy if exists subscriptions_remove on public.subscriptions;
create policy subscriptions_add on public.subscriptions for insert to authenticated with check (public.is_platform_admin());
create policy subscriptions_change on public.subscriptions for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
create policy subscriptions_remove on public.subscriptions for delete to authenticated using (public.is_platform_admin());

-- F7: the old username-to-email lookup is no longer public.
revoke execute on function public.lookup_email_by_username(text) from anon, public;

-- F8: suspended staff lose file access (invoice attachments and piece photos).
alter policy "store staff can read own invoice attachments" on storage.objects using (bucket_id = 'invoice-attachments' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can upload invoice attachments" on storage.objects with check (bucket_id = 'invoice-attachments' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can update own invoice attachments" on storage.objects using (bucket_id = 'invoice-attachments' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can delete own invoice attachments" on storage.objects using (bucket_id = 'invoice-attachments' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can read own piece photos" on storage.objects using (bucket_id = 'piece-photos' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can upload piece photos" on storage.objects with check (bucket_id = 'piece-photos' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can update own piece photos" on storage.objects using (bucket_id = 'piece-photos' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());
alter policy "store staff can delete own piece photos" on storage.objects using (bucket_id = 'piece-photos' and (storage.foldername(name))[1] in (select s.store_id::text from public.staff s where s.user_id = auth.uid() and s.suspended_at is null) and public.gm_session_ok());

revoke execute on function public.gm_invite_guard() from public, anon, authenticated;
revoke execute on function public.gm_store_org_guard() from public, anon, authenticated;
