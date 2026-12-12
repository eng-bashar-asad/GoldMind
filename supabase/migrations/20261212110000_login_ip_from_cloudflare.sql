-- Security scan of 2026-12-12 (migrations, low): login_email_for keyed its per-caller limit on the first
-- X-Forwarded-For value, which the caller writes. Use Cloudflare's cf-connecting-ip (set by Cloudflare from
-- the real connection, and overwritten if a client sends it), and fall back to X-Forwarded-For only if absent.
create or replace function public.gm_client_ip()
 returns text
 language sql
 stable
 set search_path to 'public'
as $function$
  select coalesce(
    nullif(trim(current_setting('request.headers', true)::json ->> 'cf-connecting-ip'), ''),
    nullif(trim(split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1)), ''),
    'unknown')
$function$;
revoke execute on function public.gm_client_ip() from public, anon, authenticated;

create or replace function public.login_email_for(p_username text, p_password text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare v_ip text := public.gm_client_ip(); v_user text := 'u:' || lower(trim(coalesce(p_username, ''))); v_email text; v_hash text;
begin
  if length(coalesce(p_password, '')) = 0 or length(v_user) < 5 then return null; end if;
  if (select count(*) from lookup_username_attempts where caller_ip = v_ip and attempted_at > now() - interval '60 seconds') >= 5 then
    raise exception 'RATE_LIMITED' using errcode = '42901';
  end if;
  insert into lookup_username_attempts (caller_ip) values (v_ip);
  delete from lookup_username_attempts where attempted_at < now() - interval '10 minutes';
  -- many wrong passwords for this username lately: answer slowly (guessing gets slow, the owner still gets in)
  if (select count(*) from lookup_username_attempts where caller_ip = v_user and attempted_at > now() - interval '5 minutes') >= 10 then
    perform pg_sleep(2);
  end if;
  select u.email::text, u.encrypted_password into v_email, v_hash
    from user_profiles up join auth.users u on u.id = up.id
   where lower(up.username) = lower(trim(p_username)) limit 1;
  if v_hash is null or v_hash = '' then
    perform crypt(p_password, '$2a$10$abcdefghijklmnopqrstuuJ7xJ0hX5d2h5e4lV0YbQyH3n7m1QW2e');
    insert into lookup_username_attempts (caller_ip) values (v_user);
    return null;
  end if;
  if crypt(p_password, v_hash) = v_hash then return v_email; end if;
  insert into lookup_username_attempts (caller_ip) values (v_user);
  return null;
end $function$;
