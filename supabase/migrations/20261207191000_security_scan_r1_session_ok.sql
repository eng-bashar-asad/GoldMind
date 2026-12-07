-- F3: an MFA factor the user enrolled on their own (TOTP/phone) is not GoldMind's emailed second factor.
create or replace function public.gm_session_ok() returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select auth.uid() is null
    or coalesce((select bool_or(a->>'method' not in ('password', 'totp', 'phone', 'mfa/totp', 'mfa/phone', 'webauthn', 'mfa/webauthn'))
                 from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) a), true)
    or exists (select 1 from auth.users u where u.id = auth.uid() and u.email like '%@staff.goldmind.app')
    or exists (select 1 from public.login_2fa l where l.session_id = nullif(auth.jwt()->>'session_id', '')::uuid
                 and l.user_id = auth.uid() and l.verified_at is not null);
$function$;
