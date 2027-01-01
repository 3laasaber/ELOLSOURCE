-- كلمات السر على السيرفر + قفل البيانات
-- • كلمات السر (أدمن/محاسب/كاشير/مندوبين/استعلام) محفوظة bcrypt في جدول مقفول — محدش يقراها.
-- • الدخول الصح بس هو اللي بيدّي الجهاز جلسة "staff" — والجداول بتسمح للجلسة دي بس (بعد القفل).
-- • الصفحات العامة (المتجر/الكتالوج/المندوب/فاتورة العميل) بتشتغل بدوال محددة بترجّع اللي محتاجاه بس.
-- الملف ده ينفع يتشغل أكتر من مرة بأمان، ومابيقفلش حاجة. القفل نفسه في lock.sql (بعد ما كلمات السر تتنقل للسيرفر).
-- محتاج مستخدم موظفين في Supabase Auth: إيميله وكلمة سره في saqqa_config (staff_email / staff_password).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.saqqa_config (key text primary key, value text);
alter table public.saqqa_config enable row level security;
revoke all on public.saqqa_config from anon, authenticated;

-- رقم مستخدم الموظفين (الجداول بتسمحله هو بس بعد القفل)
do $$ begin
  insert into public.saqqa_config (key, value)
  select 'staff_uid', u.id::text from auth.users u
   where u.email = (select value from public.saqqa_config where key = 'staff_email')
  on conflict (key) do update set value = excluded.value;
exception when undefined_table then null;
end $$;

create table if not exists public.saqqa_creds (
  id text primary key,                 -- admin / accountant / cashier / inquiry / cashier:<id> / rep:<id>
  role text not null check (role in ('admin', 'accountant', 'cashier', 'rep', 'inquiry')),
  name text not null default '',
  hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.saqqa_creds enable row level security;
revoke all on public.saqqa_creds from anon, authenticated;

-- محاولات غلط لكل IP (يمنع التخمين)
create table if not exists public.saqqa_guard (
  k text primary key,
  fails int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.saqqa_guard enable row level security;
revoke all on public.saqqa_guard from anon, authenticated;

-- توكنات المندوبين (بنخزن الـ hash بس)
create table if not exists public.saqqa_tokens (
  token_hash text primary key,
  cred_id text not null,
  role text not null,
  name text not null default '',
  expires_at timestamptz not null
);
alter table public.saqqa_tokens enable row level security;
revoke all on public.saqqa_tokens from anon, authenticated;

-- ---------- أدوات داخلية ----------
create or replace function public.saqqa_ip() returns text
language plpgsql stable set search_path = '' as $$
declare h json; v text;
begin
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  v := coalesce(h->>'cf-connecting-ip', split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1), '');
  v := trim(v);
  return case when v = '' then 'unknown' else left(v, 64) end;
end $$;

-- لو الـ IP مقفول بيرجع عدد الثواني الباقية، وإلا null
create or replace function public.saqqa_guard_wait() returns int
language sql stable security definer set search_path = '' as $$
  select ceil(extract(epoch from locked_until - now()))::int from public.saqqa_guard
   where k = public.saqqa_ip() and locked_until > now();
$$;

-- ٨ غلطات ورا بعض = قفل ١٥ دقيقة
create or replace function public.saqqa_guard_fail() returns void
language sql security definer set search_path = '' as $$
  insert into public.saqqa_guard as g (k, fails, updated_at) values (public.saqqa_ip(), 1, now())
  on conflict (k) do update set
    fails = case when g.updated_at < now() - interval '1 hour' then 1 else g.fails + 1 end,
    locked_until = case when g.updated_at >= now() - interval '1 hour' and g.fails + 1 >= 8
                        then now() + interval '15 minutes' else g.locked_until end,
    updated_at = now();
$$;

create or replace function public.saqqa_guard_ok() returns void
language sql security definer set search_path = '' as $$
  delete from public.saqqa_guard where k = public.saqqa_ip() or updated_at < now() - interval '1 day';
$$;

create or replace function public.saqqa_hash(p text) returns text
language sql volatile set search_path = '' as $$
  select extensions.crypt(p, extensions.gen_salt('bf', 8));
$$;

-- أول كلمة سر مطابقة من الأدوار المطلوبة
create or replace function public.saqqa_match(p text, roles text[]) returns public.saqqa_creds
language sql stable security definer set search_path = '' as $$
  select c.* from public.saqqa_creds c
   where c.role = any(roles) and length(coalesce(p, '')) > 0 and c.hash = extensions.crypt(p, c.hash)
   order by case c.role when 'admin' then 0 when 'accountant' then 1 when 'cashier' then 2 else 3 end,
            (c.id = 'cashier')   -- الكاشير باسمه قبل الكاشير العام
   limit 1;
$$;

-- الجلسة دي جلسة موظفين؟ (المستخدم الوحيد اللي الجداول بتسمحله بعد القفل)
create or replace function public.saqqa_is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.uid()::text = (select value from public.saqqa_config where key = 'staff_uid'), false);
$$;

create or replace function public.saqqa_settings_flag(k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (data->>k)::boolean from public.settings where id = 'main'), false);
$$;

-- ---------- الحالة (للجهاز يعرف هل لازم جلسة) ----------
create or replace function public.saqqa_sec_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'creds', exists (select 1 from public.saqqa_creds),
    'locked', coalesce((select value = '1' from public.saqqa_config where key = 'locked'), false)
  );
$$;

-- ---------- دخول الموظفين ----------
-- بيرجع: {ok, role, name, cred, email, pw, totp} أو {need_code} أو {error} أو {bootstrap}
create or replace function public.saqqa_login(p_password text, p_code text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare c public.saqqa_creds; w int; f public.saqqa_2fa%rowtype; has2 boolean;
begin
  w := public.saqqa_guard_wait();
  if w is not null then return jsonb_build_object('ok', false, 'error', 'locked', 'wait', w); end if;
  if not exists (select 1 from public.saqqa_creds) then return jsonb_build_object('ok', false, 'bootstrap', true); end if;
  c := public.saqqa_match(trim(p_password), array['admin', 'accountant', 'cashier']);
  if c.id = 'cashier' and public.saqqa_settings_flag('requireNamedCashier') then c := null; end if;
  if c.id is null then
    perform public.saqqa_guard_fail();
    return jsonb_build_object('ok', false, 'error', 'wrong');
  end if;
  -- التحقق بخطوتين: الدور اللي ليه تطبيق خاص، وإلا تطبيق الأدمن
  select * into f from public.saqqa_2fa where role = c.role;
  if not found then select * into f from public.saqqa_2fa where role = 'admin'; end if;
  has2 := found;
  if has2 then
    if f.locked_until is not null and f.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'locked', 'wait', ceil(extract(epoch from f.locked_until - now())));
    end if;
    if coalesce(p_code, '') = '' then return jsonb_build_object('ok', false, 'need_code', true, 'role', c.role); end if;
    if not public.saqqa_totp_ok(f.secret, p_code) then
      perform public.saqqa_2fa_fail(f.role);
      return jsonb_build_object('ok', false, 'error', 'code', 'need_code', true);
    end if;
    update public.saqqa_2fa set fails = 0, locked_until = null where role = f.role;
  end if;
  perform public.saqqa_guard_ok();
  return jsonb_build_object('ok', true, 'role', c.role, 'name', c.name, 'cred', c.id,
    'email', (select value from public.saqqa_config where key = 'staff_email'),
    'pw', (select value from public.saqqa_config where key = 'staff_password'),
    'twofa', has2, 'totp_role', case when has2 then f.role end, 'totp', case when has2 then f.secret end);
end $$;

-- أول مرة بس (الجدول فاضي): كلمات السر بتتنقل من جهاز الأدمن
-- p_list: [{id, role, name, password}] — لازم فيه أدمن بكلمة سر غير الافتراضية
create or replace function public.saqqa_creds_bootstrap(p_list jsonb, p_code text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare a jsonb; f public.saqqa_2fa%rowtype; w int; it jsonb;
begin
  w := public.saqqa_guard_wait();
  if w is not null then return jsonb_build_object('ok', false, 'error', 'locked', 'wait', w); end if;
  if exists (select 1 from public.saqqa_creds) then return jsonb_build_object('ok', false, 'error', 'exists'); end if;
  if jsonb_typeof(p_list) <> 'array' or jsonb_array_length(p_list) > 200 then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  select x into a from jsonb_array_elements(p_list) x where x->>'id' = 'admin' and x->>'role' = 'admin' limit 1;
  if a is null or length(trim(coalesce(a->>'password', ''))) < 6 or trim(a->>'password') = 'saber123456@' then
    return jsonb_build_object('ok', false, 'error', 'weak_admin');
  end if;
  select * into f from public.saqqa_2fa where role = 'admin';
  if found then
    if f.locked_until is not null and f.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'locked', 'wait', ceil(extract(epoch from f.locked_until - now())));
    end if;
    if coalesce(p_code, '') = '' then return jsonb_build_object('ok', false, 'need_code', true); end if;
    if not public.saqqa_totp_ok(f.secret, p_code) then
      perform public.saqqa_2fa_fail('admin');
      return jsonb_build_object('ok', false, 'error', 'code', 'need_code', true);
    end if;
  end if;
  for it in select x from jsonb_array_elements(p_list) x loop
    continue when coalesce(it->>'id', '') = '' or length(trim(coalesce(it->>'password', ''))) = 0;
    continue when coalesce(it->>'role', '') not in ('admin', 'accountant', 'cashier', 'rep', 'inquiry');
    insert into public.saqqa_creds (id, role, name, hash)
    values (left(it->>'id', 80), it->>'role', left(coalesce(it->>'name', ''), 80), public.saqqa_hash(trim(it->>'password')))
    on conflict (id) do nothing;
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- موافقة (أدمن على جهاز الكاشير، فتح القفل...) — لجلسة الموظفين بس
create or replace function public.saqqa_check_password(p_password text, p_roles text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare c public.saqqa_creds; w int;
begin
  if not public.saqqa_is_staff() then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  w := public.saqqa_guard_wait();
  if w is not null then return jsonb_build_object('ok', false, 'error', 'locked', 'wait', w); end if;
  c := public.saqqa_match(trim(p_password), p_roles);
  if c.id is null then perform public.saqqa_guard_fail(); return jsonb_build_object('ok', false, 'error', 'wrong'); end if;
  perform public.saqqa_guard_ok();
  return jsonb_build_object('ok', true, 'role', c.role, 'name', c.name, 'cred', c.id);
end $$;

-- ---------- إدارة كلمات السر (الأدمن) ----------
create or replace function public.saqqa_creds_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.saqqa_is_staff() then coalesce(
    (select jsonb_agg(jsonb_build_object('id', id, 'role', role, 'name', name, 'updated_at', updated_at) order by role, name)
       from public.saqqa_creds), '[]'::jsonb) end;
$$;

-- تأكيد كلمة سر الأدمن قبل أي تغيير (بنفس حماية التخمين)
create or replace function public.saqqa_admin_ok(p_admin_password text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare w int;
begin
  if not public.saqqa_is_staff() then return 'auth'; end if;
  w := public.saqqa_guard_wait();
  if w is not null then return 'locked'; end if;
  if (public.saqqa_match(trim(p_admin_password), array['admin'])).id is null then
    perform public.saqqa_guard_fail();
    return 'admin';
  end if;
  return null;
end $$;

-- إضافة/تعديل: p_password فاضي = تغيير الاسم بس
create or replace function public.saqqa_creds_set(p_admin_password text, p_id text, p_role text, p_name text, p_password text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare e text; p text := trim(coalesce(p_password, '')); old public.saqqa_creds;
begin
  e := public.saqqa_admin_ok(p_admin_password);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if coalesce(p_id, '') = '' or p_role not in ('admin', 'accountant', 'cashier', 'rep', 'inquiry') then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  if p_id in ('admin', 'accountant', 'cashier', 'inquiry') and p_role <> p_id then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  select * into old from public.saqqa_creds where id = p_id;
  if p = '' then
    if old.id is null then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
    update public.saqqa_creds set name = left(coalesce(p_name, ''), 80), updated_at = now() where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  if length(p) < 4 then return jsonb_build_object('ok', false, 'error', 'short'); end if;
  if p_role = 'admin' and (length(p) < 6 or p = 'saber123456@') then return jsonb_build_object('ok', false, 'error', 'weak_admin'); end if;
  if exists (select 1 from public.saqqa_creds where id <> p_id and hash = extensions.crypt(p, hash)) then
    return jsonb_build_object('ok', false, 'error', 'clash');
  end if;
  insert into public.saqqa_creds (id, role, name, hash, updated_at)
  values (left(p_id, 80), p_role, left(coalesce(p_name, ''), 80), public.saqqa_hash(p), now())
  on conflict (id) do update set role = excluded.role, name = excluded.name, hash = excluded.hash, updated_at = now();
  delete from public.saqqa_tokens where cred_id = p_id;   -- الكود اتغير = المندوب يدخل تاني
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.saqqa_creds_delete(p_admin_password text, p_id text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare e text;
begin
  e := public.saqqa_admin_ok(p_admin_password);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if p_id = 'admin' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  delete from public.saqqa_creds where id = p_id;
  delete from public.saqqa_tokens where cred_id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- المندوبين ----------
create or replace function public.saqqa_token_row(p_token text) returns public.saqqa_tokens
language sql stable security definer set search_path = '' as $$
  select * from public.saqqa_tokens
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') and expires_at > now();
$$;

create or replace function public.saqqa_rep_login(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.saqqa_creds; w int; tok text; st jsonb; r jsonb; nm text := ''; cid text; rl text;
begin
  w := public.saqqa_guard_wait();
  if w is not null then return jsonb_build_object('ok', false, 'error', 'locked', 'wait', w); end if;
  p_code := trim(coalesce(p_code, ''));
  if p_code = '' then return jsonb_build_object('ok', false, 'error', 'wrong'); end if;
  if exists (select 1 from public.saqqa_creds) then
    c := public.saqqa_match(p_code, array['rep', 'inquiry']);
    if c.id is not null then cid := c.id; rl := c.role; nm := case when c.role = 'rep' then c.name else '' end; end if;
  else
    -- قبل نقل كلمات السر: نفس الطريقة القديمة (أكواد المندوبين في الإعدادات، أو كلمة الاستعلام الافتراضية)
    select data into st from public.settings where id = 'main';
    select x into r from jsonb_array_elements(coalesce(st->'repUsers', '[]'::jsonb)) x
     where coalesce(x->>'code', '') = p_code and coalesce(x->>'name', '') <> '' limit 1;
    if r is not null then cid := 'rep:' || (r->>'name'); rl := 'rep'; nm := r->>'name';
    elsif p_code = '261179' then cid := 'inquiry'; rl := 'inquiry';
    end if;
  end if;
  if cid is null then perform public.saqqa_guard_fail(); return jsonb_build_object('ok', false, 'error', 'wrong'); end if;
  perform public.saqqa_guard_ok();
  delete from public.saqqa_tokens where expires_at < now();
  tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.saqqa_tokens (token_hash, cred_id, role, name, expires_at)
  values (encode(extensions.digest(tok, 'sha256'), 'hex'), cid, rl, nm, now() + interval '60 days');
  return jsonb_build_object('ok', true, 'token', tok, 'name', nm, 'role', rl);
end $$;

create or replace function public.saqqa_rep_check(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when t.token_hash is null then jsonb_build_object('ok', false)
              else jsonb_build_object('ok', true, 'name', t.name, 'role', t.role) end
    from (select (public.saqqa_token_row(p_token)).*) t;
$$;

-- ---------- الصفحات العامة ----------
-- صفوف خفيفة بصفحات (updated_at, id): الأصناف لأي حد، العملاء للمندوب بتوكن بس
create or replace function public.saqqa_pub_rows(p_table text, p_since timestamptz default null, p_after text default '',
  p_limit int default 1000, p_token text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare lim int := least(greatest(coalesce(p_limit, 1000), 1), 1000); res jsonb;
begin
  if p_table = 'products' then
    select coalesce(jsonb_agg(x order by x->>'updated_at', x->>'id'), '[]'::jsonb) into res from (
      select jsonb_strip_nulls(jsonb_build_object('id', id, 'updated_at', updated_at,
        'code', data->'code', 'name', data->'name', 'price', data->'price', 'priceRetail', data->'priceRetail',
        'stock', data->'stock', 'category', data->'category', 'barcode', data->'barcode', 'packName', data->'packName',
        'packQty', data->'packQty', 'packPrice', data->'packPrice', 'hidden', data->'hidden',
        'offer', data->'offer', 'tiers', data->'tiers')) x
      from public.products
      where p_since is null or (updated_at, id) > (p_since, coalesce(p_after, ''))
      order by updated_at, id limit lim) s;
    return res;
  elsif p_table = 'customers' then
    if (public.saqqa_token_row(p_token)).token_hash is null and not public.saqqa_is_staff() then return null; end if;
    select coalesce(jsonb_agg(x order by x->>'updated_at', x->>'id'), '[]'::jsonb) into res from (
      select jsonb_strip_nulls(jsonb_build_object('id', id, 'updated_at', updated_at,
        'name', data->'name', 'phone', data->'phone', 'priceType', data->'priceType')) x
      from public.customers
      where p_since is null or (updated_at, id) > (p_since, coalesce(p_after, ''))
      order by updated_at, id limit lim) s;
    return res;
  end if;
  return null;
end $$;

-- كل الـ ids (مرة في اليوم — عشان الجهاز يشيل اللي اتمسح)
create or replace function public.saqqa_pub_ids(p_table text, p_token text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_table = 'products' then
    return coalesce((select jsonb_agg(id) from public.products), '[]'::jsonb);
  elsif p_table = 'customers' then
    if (public.saqqa_token_row(p_token)).token_hash is null and not public.saqqa_is_staff() then return null; end if;
    return coalesce((select jsonb_agg(id) from public.customers), '[]'::jsonb);
  end if;
  return null;
end $$;

create or replace function public.saqqa_pub_images(p_ids text[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'image', coalesce(data->>'image', ''))), '[]'::jsonb)
    from public.products where id = any(p_ids[1:40]);
$$;

-- الإعدادات اللي تنفع تتعرض للزباين (من غير الكاشيرين والمندوبين والواتساب والنسخ الاحتياطي...)
create or replace function public.saqqa_pub_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select (data - array['cashiers', 'repUsers', 'wa', 'alerts', 'backupUrl', 'dailyReport', 'debtReminder', 'perms',
                       'pin', 'adminPassword', 'accountantPassword', 'inquiryPassword'])
         || jsonb_build_object('perms', jsonb_build_object('showStockInquiry', coalesce(data->'perms'->'showStockInquiry', 'false'::jsonb)))
    from public.settings where id = 'main';
$$;

-- فاتورة واحدة بالـ id (uuid عشوائي — اللينك اللي بيتبعت للعميل)
create or replace function public.saqqa_pub_invoice(p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select data from public.invoices where id = p_id and length(p_id) >= 16;
$$;

-- طلب من التاجر/المندوب: إضافة بس (مايقدرش يعدل طلب موجود)
create or replace function public.saqqa_submit_order(p_row jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare rid text; row jsonb; ts text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if jsonb_typeof(p_row) <> 'object' or length(p_row::text) > 300000 then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  rid := coalesce(nullif(p_row->>'id', ''), gen_random_uuid()::text);
  if length(rid) > 80 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  row := (p_row - 'review' - 'repVerified') || jsonb_build_object('id', rid, 'status', 'جديد', 'createdAt', ts);
  insert into public.store_orders (id, data, updated_at) values (rid, row, now()) on conflict (id) do nothing;
  return jsonb_build_object('ok', true, 'row', (select data from public.store_orders where id = rid));
end $$;

-- كشف حساب عميل للمندوب (أحدث الفواتير الأول + عنوان العميل)
create or replace function public.saqqa_rep_account(p_token text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (public.saqqa_token_row(p_token)).token_hash is null and not public.saqqa_is_staff() then return null; end if;
  return jsonb_build_object(
    'address', (select data->>'address' from public.customers where data->>'name' = p_name limit 1),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'type', data->'type', 'number', data->'number',
        'date', data->'date', 'totals', data->'totals',
        'itemsCount', jsonb_array_length(case when jsonb_typeof(data->'items') = 'array' then data->'items' else '[]'::jsonb end)))
      from (select id, data from public.invoices where data->'customer'->>'name' = p_name order by data->>'date' desc nulls last limit 300) i), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'date', data->'date', 'amount', data->'amount',
        'number', data->'number', 'customerName', data->'customerName'))
      from (select id, data from public.payments where data->>'customerName' = p_name order by data->>'date' desc nulls last limit 300) p), '[]'::jsonb));
end $$;

-- ---------- الصلاحيات ----------
revoke execute on function public.saqqa_ip() from public, anon, authenticated;
revoke execute on function public.saqqa_guard_wait() from public, anon, authenticated;
revoke execute on function public.saqqa_guard_fail() from public, anon, authenticated;
revoke execute on function public.saqqa_guard_ok() from public, anon, authenticated;
revoke execute on function public.saqqa_hash(text) from public, anon, authenticated;
revoke execute on function public.saqqa_match(text, text[]) from public, anon, authenticated;
revoke execute on function public.saqqa_settings_flag(text) from public, anon, authenticated;
revoke execute on function public.saqqa_admin_ok(text) from public, anon, authenticated;
revoke execute on function public.saqqa_token_row(text) from public, anon, authenticated;
revoke execute on function public.saqqa_is_staff() from public, anon;
grant execute on function public.saqqa_is_staff() to authenticated;

revoke execute on function public.saqqa_sec_status() from public;
revoke execute on function public.saqqa_login(text, text) from public;
revoke execute on function public.saqqa_creds_bootstrap(jsonb, text) from public;
revoke execute on function public.saqqa_check_password(text, text[]) from public, anon;
revoke execute on function public.saqqa_creds_list() from public, anon;
revoke execute on function public.saqqa_creds_set(text, text, text, text, text) from public, anon;
revoke execute on function public.saqqa_creds_delete(text, text) from public, anon;
revoke execute on function public.saqqa_rep_login(text) from public;
revoke execute on function public.saqqa_rep_check(text) from public;
revoke execute on function public.saqqa_pub_rows(text, timestamptz, text, int, text) from public;
revoke execute on function public.saqqa_pub_ids(text, text) from public;
revoke execute on function public.saqqa_pub_images(text[]) from public;
revoke execute on function public.saqqa_pub_settings() from public;
revoke execute on function public.saqqa_pub_invoice(text) from public;
revoke execute on function public.saqqa_submit_order(jsonb) from public;
revoke execute on function public.saqqa_rep_account(text, text) from public;

grant execute on function public.saqqa_sec_status() to anon, authenticated;
grant execute on function public.saqqa_login(text, text) to anon, authenticated;
grant execute on function public.saqqa_creds_bootstrap(jsonb, text) to anon, authenticated;
grant execute on function public.saqqa_rep_login(text) to anon, authenticated;
grant execute on function public.saqqa_rep_check(text) to anon, authenticated;
grant execute on function public.saqqa_pub_rows(text, timestamptz, text, int, text) to anon, authenticated;
grant execute on function public.saqqa_pub_ids(text, text) to anon, authenticated;
grant execute on function public.saqqa_pub_images(text[]) to anon, authenticated;
grant execute on function public.saqqa_pub_settings() to anon, authenticated;
grant execute on function public.saqqa_pub_invoice(text) to anon, authenticated;
grant execute on function public.saqqa_submit_order(jsonb) to anon, authenticated;
grant execute on function public.saqqa_rep_account(text, text) to anon, authenticated;
grant execute on function public.saqqa_check_password(text, text[]) to authenticated;
grant execute on function public.saqqa_creds_list() to authenticated;
grant execute on function public.saqqa_creds_set(text, text, text, text, text) to authenticated;
grant execute on function public.saqqa_creds_delete(text, text) to authenticated;
