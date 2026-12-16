-- التحقق بخطوتين (Google Authenticator / Microsoft Authenticator) لدخول الموظفين
-- السر محفوظ في جدول مقفول (RLS من غير أي سياسة) — محدش يقدر يقراه بمفتاح الموقع.
-- الكود بيتراجع هنا على السيرفر، والدوال بس هي اللي بتلمس الجدول.
-- الملف ده ينفع يتشغل أكتر من مرة بأمان.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.saqqa_2fa (
  role text primary key,            -- admin / accountant / cashier
  secret text not null,             -- Base32
  fails int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz default now()
);
alter table public.saqqa_2fa enable row level security;
revoke all on public.saqqa_2fa from anon, authenticated;

-- فك Base32
create or replace function public.saqqa_b32(s text) returns bytea
language plpgsql immutable set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  bits int := 0; val bigint := 0; res bytea := ''::bytea; idx int; i int;
begin
  s := upper(regexp_replace(coalesce(s, ''), '[\s=]', '', 'g'));
  for i in 1..length(s) loop
    idx := strpos(alphabet, substr(s, i, 1)) - 1;
    if idx < 0 then raise exception 'bad base32'; end if;
    val := (val << 5) | idx;
    bits := bits + 5;
    if bits >= 8 then
      bits := bits - 8;
      res := res || set_byte('\x00'::bytea, 0, ((val >> bits) & 255)::int);
      val := val & ((1::bigint << bits) - 1);
    end if;
  end loop;
  return res;
end $$;

-- كود TOTP (RFC 6238: SHA1، ٦ أرقام، كل ٣٠ ثانية) لخطوة زمنية معيّنة
create or replace function public.saqqa_totp_at(secret text, step bigint) returns text
language plpgsql immutable set search_path = '' as $$
declare h bytea; o int; bin bigint;
begin
  h := extensions.hmac(decode(lpad(to_hex(step), 16, '0'), 'hex'), public.saqqa_b32(secret), 'sha1');
  o := get_byte(h, 19) & 15;
  bin := ((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1)::bigint << 16)
       | (get_byte(h, o + 2)::bigint << 8) | get_byte(h, o + 3)::bigint;
  return lpad((bin % 1000000)::text, 6, '0');
end $$;

-- الكود صح؟ (بنقبل الـ٣٠ ثانية اللي قبل واللي بعد عشان فرق الساعة)
create or replace function public.saqqa_totp_ok(secret text, code text) returns boolean
language plpgsql stable set search_path = '' as $$
declare t bigint := floor(extract(epoch from clock_timestamp()) / 30); d int;
begin
  code := regexp_replace(coalesce(code, ''), '\D', '', 'g');
  if length(code) <> 6 then return false; end if;
  for d in -1..1 loop
    if public.saqqa_totp_at(secret, t + d) = code then return true; end if;
  end loop;
  return false;
end $$;

-- محاولة غلط: بعد ٥ غلطات ورا بعض القفل ١٠ دقايق (يمنع التخمين)
create or replace function public.saqqa_2fa_fail(p_role text) returns void
language sql security definer set search_path = '' as $$
  update public.saqqa_2fa
     set fails = fails + 1,
         locked_until = case when fails + 1 >= 5 then now() + interval '10 minutes' else locked_until end
   where role = p_role;
$$;

-- الحالة: متفعل ولا لأ، وأنهي أدوار ليها تطبيق خاص (من غير أي سر)
create or replace function public.saqqa_2fa_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enabled', exists (select 1 from public.saqqa_2fa where role = 'admin'),
    'roles', coalesce((select jsonb_agg(role order by role) from public.saqqa_2fa), '[]'::jsonb)
  );
$$;

-- التحقق وقت الدخول: الدور اللي ليه تطبيق خاص بيستخدمه، وإلا كود الأدمن
-- لما الكود يبقى صح بيرجع السر عشان الجهاز يقدر يتحقق لوحده لو النت قطع بعد كده
create or replace function public.saqqa_2fa_verify(p_role text, p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.saqqa_2fa%rowtype;
begin
  select * into r from public.saqqa_2fa where role = p_role;
  if not found then select * into r from public.saqqa_2fa where role = 'admin'; end if;
  if not found then return jsonb_build_object('ok', true, 'enabled', false); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('ok', false, 'enabled', true, 'locked', true,
      'wait', ceil(extract(epoch from r.locked_until - now())));
  end if;
  if public.saqqa_totp_ok(r.secret, p_code) then
    update public.saqqa_2fa set fails = 0, locked_until = null where role = r.role;
    return jsonb_build_object('ok', true, 'enabled', true, 'role', r.role, 'secret', r.secret);
  end if;
  perform public.saqqa_2fa_fail(r.role);
  return jsonb_build_object('ok', false, 'enabled', true);
end $$;

-- تفعيل/تغيير تطبيق لدور: لازم كود من التطبيق الجديد (يثبت إنه اتسجّل صح)،
-- ولو التحقق متفعل أصلاً لازم كمان كود الأدمن الحالي
create or replace function public.saqqa_2fa_set(p_role text, p_secret text, p_code text, p_admin_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.saqqa_2fa%rowtype;
begin
  if p_role not in ('admin', 'accountant', 'cashier') then
    return jsonb_build_object('ok', false, 'error', 'role');
  end if;
  p_secret := upper(regexp_replace(coalesce(p_secret, ''), '[\s=]', '', 'g'));
  if p_secret !~ '^[A-Z2-7]{16,64}$' then return jsonb_build_object('ok', false, 'error', 'secret'); end if;
  select * into a from public.saqqa_2fa where role = 'admin';
  if found then
    if a.locked_until is not null and a.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'locked', 'wait', ceil(extract(epoch from a.locked_until - now())));
    end if;
    if not public.saqqa_totp_ok(a.secret, p_admin_code) then
      perform public.saqqa_2fa_fail('admin');
      return jsonb_build_object('ok', false, 'error', 'admin_code');
    end if;
    update public.saqqa_2fa set fails = 0, locked_until = null where role = 'admin';
  elsif p_role <> 'admin' then
    return jsonb_build_object('ok', false, 'error', 'admin_first');
  end if;
  if not public.saqqa_totp_ok(p_secret, p_code) then return jsonb_build_object('ok', false, 'error', 'code'); end if;
  insert into public.saqqa_2fa (role, secret) values (p_role, p_secret)
  on conflict (role) do update set secret = excluded.secret, fails = 0, locked_until = null, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- إلغاء: دور يرجع لكود الأدمن، أو (لو admin) إيقاف التحقق كله — بكود الأدمن
create or replace function public.saqqa_2fa_clear(p_role text, p_admin_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.saqqa_2fa%rowtype;
begin
  select * into a from public.saqqa_2fa where role = 'admin';
  if not found then return jsonb_build_object('ok', true); end if;
  if a.locked_until is not null and a.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'wait', ceil(extract(epoch from a.locked_until - now())));
  end if;
  if not public.saqqa_totp_ok(a.secret, p_admin_code) then
    perform public.saqqa_2fa_fail('admin');
    return jsonb_build_object('ok', false, 'error', 'admin_code');
  end if;
  if p_role = 'admin' then delete from public.saqqa_2fa;
  else delete from public.saqqa_2fa where role = p_role; end if;
  return jsonb_build_object('ok', true);
end $$;

-- الدوال الداخلية مش متاحة من بره — بس الخمسة بتوع الموقع
revoke execute on function public.saqqa_b32(text) from public, anon, authenticated;
revoke execute on function public.saqqa_totp_at(text, bigint) from public, anon, authenticated;
revoke execute on function public.saqqa_totp_ok(text, text) from public, anon, authenticated;
revoke execute on function public.saqqa_2fa_fail(text) from public, anon, authenticated;
grant execute on function public.saqqa_2fa_status() to anon, authenticated;
grant execute on function public.saqqa_2fa_verify(text, text) to anon, authenticated;
grant execute on function public.saqqa_2fa_set(text, text, text, text) to anon, authenticated;
grant execute on function public.saqqa_2fa_clear(text, text) to anon, authenticated;
