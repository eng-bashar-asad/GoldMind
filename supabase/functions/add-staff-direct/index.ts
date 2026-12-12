// Supabase Edge Function: add-staff-direct
//
// Creates a working login for a new employee immediately (no confirmation
// email, no OTP wait). Called from staff-permissions-ar.html by the owner or
// anyone with manage_staff.
//
// Username OR email is enough:
//  - username only  -> a private placeholder email is synthesized (never emailed)
//  - email only     -> a username is derived from the email (made unique)
//  - both           -> both are used as given
//
// Security: an email that already has an account is NEVER taken over (no
// password reset, no username change). If the caller already manages that person
// in another company, the same account is simply added here (linked: true);
// otherwise the caller is told to use the email invite instead. A failed add removes the account it just created.

import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function generatePassword(length = 10) {
  // No look-alike characters (0/O, 1/l/I): often read off one screen and typed on another.
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

const USERNAME_RE = /^[a-zA-Z0-9_.]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// "Ahmad.Sales+1@gmail.com" -> "ahmad.sales1"
function usernameBaseFromEmail(email: string) {
  let base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_.]/g, '').replace(/^[._]+|[._]+$/g, '');
  base = base.slice(0, 16);
  if (base.length < 3) base = (base + 'staff').slice(0, 8);
  return base;
}

// An existing account may be added directly only when the caller already manages that same
// person in another company (owner / manage_staff there): e.g. one owner with several companies.
// Nothing about the account changes (no password, no username): the person signs in as before.
async function linkIfManagedElsewhere(admin: any, callerId: string, userId: string, store_id: string) {
  const { data: mine } = await admin.from('staff').select('store_id, role, permissions').eq('user_id', callerId).is('suspended_at', null);
  const managed = (mine || []).filter((r: any) => r.store_id !== store_id && (r.role === 'owner' || r.permissions?.manage_staff === true)).map((r: any) => r.store_id);
  if (!managed.length) return false;
  const { data: his } = await admin.from('staff').select('id').eq('user_id', userId).in('store_id', managed).limit(1);
  return !!(his && his.length);
}

async function linkExisting(admin: any, userId: string, store_id: string, staff_id: string | undefined, full_name: string, permissions: any, whatsapp_phone: string | undefined, username: string | null, email: string | null) {
  const { data: here } = await admin.from('staff').select('id').eq('user_id', userId).eq('store_id', store_id).maybeSingle();
  if (here) return json({ error: 'هذا الحساب موظف بالفعل في هذا المتجر' }, 400);
  const { error } = staff_id
    ? await admin.from('staff').update({ user_id: userId, full_name, permissions: permissions || {}, whatsapp_phone: whatsapp_phone || null })
        .eq('id', staff_id).eq('store_id', store_id).is('user_id', null)
    : await admin.from('staff').insert({ store_id, user_id: userId, full_name, role: 'staff', permissions: permissions || {}, whatsapp_phone: whatsapp_phone || null });
  if (error) return json({ error: 'تعذّر حفظ بيانات الموظف: ' + error.message }, 400);
  return json({ success: true, linked: true, username, email });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const { store_id, full_name, username: rawUsername, email: rawEmail, password: chosenPassword, whatsapp_phone, permissions, staff_id } = await req.json();

    const givenUsername = rawUsername ? String(rawUsername).trim() : '';
    const givenEmail = rawEmail ? String(rawEmail).trim().toLowerCase() : '';

    if (!store_id || !full_name) return json({ error: 'اسم الموظف ومعرف المتجر مطلوبان' }, 400);
    if (!givenUsername && !givenEmail) return json({ error: 'أدخل اسم مستخدم أو بريد إلكتروني للموظف' }, 400);
    if (givenUsername && !USERNAME_RE.test(givenUsername)) {
      return json({ error: 'اسم المستخدم يجب أن يكون 3-20 خانة (حروف إنجليزية/أرقام/_ فقط، بدون مسافات)' }, 400);
    }
    if (givenEmail && !EMAIL_RE.test(givenEmail)) return json({ error: 'صيغة البريد الإلكتروني غير صحيحة' }, 400);

    const password = (chosenPassword && String(chosenPassword).length >= 6) ? String(chosenPassword) : (chosenPassword ? null : generatePassword());
    if (password === null) return json({ error: 'كلمة السر يجب أن تكون 6 أحرف على الأقل' }, 400);

    const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
    const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
    const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization') || '';
    const callerClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user: callerUser }, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !callerUser) return json({ error: 'الجلسة غير صالحة، سجّل الدخول من جديد' }, 401);
    // a password sign-in must have finished the emailed-code step (same rule as the database: gm_session_ok)
    const { data: twoFaOk } = await callerClient.rpc('gm_session_ok');
    if (twoFaOk !== true) return json({ error: 'أكمل التحقق برمز البريد الإلكتروني أولاً ثم أعد المحاولة', code: '2FA_REQUIRED' }, 403);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    const { data: callerStaff } = await admin
      .from('staff').select('role, permissions')
      .eq('user_id', callerUser.id).eq('store_id', store_id).is('suspended_at', null).maybeSingle();
    const canManageStaff = callerStaff?.role === 'owner' || callerStaff?.permissions?.manage_staff === true;
    if (!canManageStaff) return json({ error: 'ليس لديك صلاحية إضافة موظفين' }, 403);

    // Creating the login of a staff member added earlier without one (kept by name, e.g. as a seller):
    // the same staff row gets the account, so everything already recorded in his name stays his.
    let keptPerms: Record<string, unknown> = {};
    if (staff_id) {
      const { data: target } = await admin.from('staff').select('id, user_id, role, permissions').eq('id', staff_id).eq('store_id', store_id).maybeSingle();
      if (!target) return json({ error: 'الموظف غير موجود في هذا المتجر' }, 400);
      if (target.user_id) return json({ error: 'هذا الموظف لديه حساب دخول مسبقاً' }, 400);
      if (target.role === 'owner' && callerStaff?.role !== 'owner') return json({ error: 'لا يمكن تعديل حساب المالك' }, 403);
      keptPerms = target.permissions || {};
    }
    // Same rule as the database guard (gm_staff_guard): a non-owner grants only what they hold.
    if (callerStaff?.role !== 'owner') {
      const extra = Object.keys(permissions || {}).filter((k) => permissions[k] === true
        && callerStaff?.permissions?.[k] !== true && keptPerms[k] !== true);
      if (extra.length) return json({ error: 'لا يمكنك منح صلاحية لا تملكها (' + extra.join('، ') + ')' }, 403);
      // nor create a login (with a password the manager chose) for a kept staff row that already holds
      // permissions the manager lacks (security scan 2026-12-12, F5)
      const keptBeyond = Object.keys(keptPerms).filter((k) => keptPerms[k] === true && callerStaff?.permissions?.[k] !== true);
      if (keptBeyond.length) return json({ error: 'لدى هذا الموظف صلاحيات ليست لديك، ولا ينشئ حساب دخوله إلا مالك الشركة' }, 403);
    }

    // Username: as given (must be free), or derived from the email and made unique.
    let username = givenUsername;
    if (username) {
      const { data: taken } = await admin.from('user_profiles').select('id').ilike('username', username).maybeSingle();
      if (taken) {
        if (!givenEmail && await linkIfManagedElsewhere(admin, callerUser.id, taken.id, store_id)) {
          return await linkExisting(admin, taken.id, store_id, staff_id, full_name, permissions, whatsapp_phone, username, null);
        }
        return json({ error: 'اسم المستخدم هذا مستخدم مسبقاً — اختر اسماً غيره' }, 400);
      }
    } else {
      const base = usernameBaseFromEmail(givenEmail);
      username = '';
      for (let i = 0; i < 30 && !username; i++) {
        const candidate = i === 0 ? base : base.slice(0, 16) + (i < 10 ? i : Math.floor(Math.random() * 9000 + 1000));
        const { data: taken } = await admin.from('user_profiles').select('id').ilike('username', candidate).maybeSingle();
        if (!taken) username = candidate;
      }
      if (!username) return json({ error: 'تعذّر توليد اسم مستخدم — أدخل اسم مستخدم يدوياً' }, 400);
    }

    const email = givenEmail || `${username.toLowerCase()}.${String(store_id).slice(0, 8)}@staff.goldmind.app`;

    // Existing account with this email?
    const { data: userList } = await admin.auth.admin.listUsers({ perPage: 1000 });
    const existingUser = userList.users.find((u) => (u.email || '').toLowerCase() === email);

    // An existing account is never modified here (no password reset): this
    // endpoint is open to every company owner, so reusing accounts would let
    // one company take over anyone else's login, including platform admins.
    if (existingUser) {
      const { data: here } = await admin.from('staff').select('id').eq('user_id', existingUser.id).eq('store_id', store_id).maybeSingle();
      if (here) return json({ error: 'هذا الحساب موظف بالفعل في هذا المتجر' }, 400);
      if (await linkIfManagedElsewhere(admin, callerUser.id, existingUser.id, store_id)) {
        const { data: prof } = await admin.from('user_profiles').select('username').eq('id', existingUser.id).maybeSingle();
        return await linkExisting(admin, existingUser.id, store_id, staff_id, full_name, permissions, whatsapp_phone, prof?.username || null, email);
      }
      return json({ error: 'هذا البريد الإلكتروني لديه حساب GoldMind مسبقاً. استخدم خيار "دعوة بالبريد الإلكتروني" في الأسفل، وسيدخل الموظف بحسابه نفسه.' }, 400);
    }

    const { data: newUser, error: createErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (createErr || !newUser) return json({ error: 'تعذّر إنشاء الحساب: ' + createErr?.message }, 400);
    const userId = newUser.user.id;

    const { error: profileErr } = await admin.from('user_profiles').upsert({ id: userId, username });
    if (profileErr) {
      await admin.auth.admin.deleteUser(userId); // no half-created accounts left behind
      return json({ error: 'تعذّر حفظ اسم المستخدم: ' + profileErr.message }, 400);
    }

    const { error: staffErr } = staff_id
      ? await admin.from('staff').update({ user_id: userId, full_name, permissions: permissions || {}, whatsapp_phone: whatsapp_phone || null })
          .eq('id', staff_id).eq('store_id', store_id).is('user_id', null)
      : await admin.from('staff').insert({
          store_id,
          user_id: userId,
          full_name,
          role: 'staff',
          permissions: permissions || {},
          whatsapp_phone: whatsapp_phone || null,
        });
    if (staffErr) {
      await admin.auth.admin.deleteUser(userId);
      return json({ error: 'تعذّر حفظ بيانات الموظف: ' + staffErr.message }, 400);
    }

    return json({ success: true, username, email, temp_password: password });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
