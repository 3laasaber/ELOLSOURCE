-- سكيما التخزين السحابي لنظام كاشير السقا
-- شغّل الملف ده مرة واحدة في Supabase: SQL Editor -> New query -> الصق -> Run

create table if not exists products (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists customers (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists invoices (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists payments (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists expenses (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists suppliers (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists purchases (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists stocktakes (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists daycloses (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists audit (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists settings (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists store_orders (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists quotes (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

-- سجلات إضافية (شيكات وأقساط وموظفين ومرتبات) — جدول واحد، ونوع السجل في data->>'kind'
create table if not exists extras (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);

-- تفعيل RLS (Row Level Security) على كل الجداول — طبقة حماية على السحابة
-- ملاحظة أمان: النظام بيستخدم مفتاح anon مشترك عشان يشتغل أوف لاين ويتزامن ببساطة،
--   فالسياسات بتسمح بالقراءة والكتابة بالمفتاح ده (زي أي نظام محل واحد).
--   *كلمات السر (أدمن/محاسب/كاشير/استعلام) مش بتترفع للسحابة خالص* — بتفضل محلية
--   على كل جهاز، فحتى لو حد وصل للمفتاح ميقدرش يقرا كلمات السر.
--   لأمان أعلى (فصل كل مستخدم): فعّل Supabase Auth وغيّر using(true) لـ using(auth.uid() is not null).
alter table products enable row level security;
alter table customers enable row level security;
alter table invoices enable row level security;
alter table payments enable row level security;
alter table expenses enable row level security;
alter table suppliers enable row level security;
alter table purchases enable row level security;
alter table stocktakes enable row level security;

drop policy if exists "allow all suppliers" on suppliers;
create policy "allow all suppliers" on suppliers for all using (true) with check (true);

drop policy if exists "allow all purchases" on purchases;
create policy "allow all purchases" on purchases for all using (true) with check (true);

drop policy if exists "allow all stocktakes" on stocktakes;
create policy "allow all stocktakes" on stocktakes for all using (true) with check (true);
alter table daycloses enable row level security;
alter table audit enable row level security;
alter table settings enable row level security;

drop policy if exists "allow all payments" on payments;
create policy "allow all payments" on payments for all using (true) with check (true);

drop policy if exists "allow all expenses" on expenses;
create policy "allow all expenses" on expenses for all using (true) with check (true);

drop policy if exists "allow all daycloses" on daycloses;
create policy "allow all daycloses" on daycloses for all using (true) with check (true);

drop policy if exists "allow all audit" on audit;
create policy "allow all audit" on audit for all using (true) with check (true);

drop policy if exists "allow all products" on products;
create policy "allow all products" on products for all using (true) with check (true);

drop policy if exists "allow all customers" on customers;
create policy "allow all customers" on customers for all using (true) with check (true);

drop policy if exists "allow all invoices" on invoices;
create policy "allow all invoices" on invoices for all using (true) with check (true);

drop policy if exists "allow all settings" on settings;
create policy "allow all settings" on settings for all using (true) with check (true);

alter table store_orders enable row level security;
drop policy if exists "allow all store_orders" on store_orders;
create policy "allow all store_orders" on store_orders for all using (true) with check (true);

alter table quotes enable row level security;
drop policy if exists "allow all quotes" on quotes;
create policy "allow all quotes" on quotes for all using (true) with check (true);

-- الشيكات والمرتبات بيانات حساسة: مقفولة من الأول — من غير سياسة للمفتاح العام.
-- السماح لجلسة الموظفين بييجي من supabase/extras.sql (بعد security.sql)
alter table extras enable row level security;

-- المزامنة اللحظية (Realtime): أي تعديل من جهاز بيوصل لباقي الأجهزة فوراً
-- (الجدول اللي متضاف قبل كده بيتعدّى بدل ما يوقف باقي الكود — عشان الملف يتشغل أكتر من مرة بأمان)
do $$
declare t text;
begin
  foreach t in array array['products','customers','invoices','payments','expenses','suppliers','purchases',
                           'stocktakes','daycloses','settings','store_orders','quotes','extras'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- سرعة السيرفر: كل جهاز بيسأل "إيه اللي اتغير من آخر مرة؟" — من غير فهرس على updated_at
-- السؤال ده كان بيقرا الجدول كله ويرتبه كل مرة.
-- ووقت التعديل بقى بيتحط من السيرفر نفسه، فجهاز ساعته غلط مايخليش الأجهزة التانية تفوّت تعديلاته.
create or replace function saqqa_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['products','customers','invoices','payments','expenses','suppliers','purchases',
                           'stocktakes','daycloses','audit','settings','store_orders','quotes','extras'] loop
    execute format('create index if not exists %I on %I (updated_at, id)', t || '_updated_at_idx', t);
    execute format('drop trigger if exists saqqa_touch on %I', t);
    execute format('create trigger saqqa_touch before insert or update on %I for each row execute function saqqa_touch()', t);
  end loop;
end $$;

-- خفة المزامنة: «إيه اللي اتغير؟» في طلب واحد بدل سحب ١٢ جدول — آخر تعديل لكل جدول بالميكروثانية
create or replace function public.saqqa_changes() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'products',     (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.products),
    'customers',    (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.customers),
    'invoices',     (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.invoices),
    'payments',     (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.payments),
    'expenses',     (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.expenses),
    'suppliers',    (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.suppliers),
    'purchases',    (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.purchases),
    'quotes',       (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.quotes),
    'stocktakes',   (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.stocktakes),
    'daycloses',    (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.daycloses),
    'settings',     (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.settings),
    'store_orders', (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.store_orders),
    'extras',       (select (extract(epoch from max(updated_at)) * 1000000)::bigint::text from public.extras)
  );
$$;
grant execute on function public.saqqa_changes() to anon, authenticated;

-- سجل العمليات بيتمسح لوحده بعد ٤ شهور عشان مايكبرش للأبد
create or replace function public.saqqa_audit_retention() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.audit where updated_at < now() - interval '120 days';
  return null;
end $$;
revoke execute on function public.saqqa_audit_retention() from public, anon, authenticated;
drop trigger if exists saqqa_audit_retention on public.audit;
create trigger saqqa_audit_retention after insert on public.audit
  for each statement execute function public.saqqa_audit_retention();
