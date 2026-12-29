-- بوابة الواتساب: تخزين جلسة الواتساب (مشفّرة من البوابة) + طابور رسائل السيرفر + التقرير اليومي من السيرفر
-- • wa_kv: الجلسة والطابور — القيم مشفّرة AES-256-GCM من البوابة، والجدول مقفول تماماً
-- • البوابة بتوصل بس عن طريق دوال بتطلب سر البوابة (sha256 بتاعه متخزن في saqqa_config.wa_gateway_hash)
-- • saqqa_wa_tick كل 5 دقايق: تقرير آخر اليوم للأدمن حتى لو البرنامج مقفول + ping يمنع Render المجاني من النوم وقت الشغل

create extension if not exists pgcrypto;
create extension if not exists pg_net;

create table if not exists public.wa_kv (
  k text primary key,
  v text not null,
  updated_at timestamptz not null default now()
);
alter table public.wa_kv enable row level security;
revoke all on public.wa_kv from public, anon, authenticated;

create table if not exists public.wa_outbox (
  id bigserial primary key,
  dedupe text unique,
  kind text not null default 'report',
  phone text not null,
  body text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  done_at timestamptz,
  result text
);
alter table public.wa_outbox enable row level security;
revoke all on public.wa_outbox from public, anon, authenticated;
revoke all on sequence public.wa_outbox_id_seq from public, anon, authenticated;

create or replace function public.saqqa_wa_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(length(p_secret) >= 32 and exists (
    select 1 from saqqa_config where key = 'wa_gateway_hash'
      and value = encode(extensions.digest(p_secret, 'sha256'), 'hex')), false)
$$;
revoke all on function public.saqqa_wa_ok(text) from public, anon, authenticated;

create or replace function public.wa_kv_all(p_secret text)
returns table (k text, v text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not saqqa_wa_ok(p_secret) then raise exception 'denied' using errcode = '42501'; end if;
  return query select w.k, w.v from wa_kv w;
end $$;

create or replace function public.wa_kv_put(p_secret text, p_set jsonb default '{}', p_del text[] default '{}')
returns integer
language plpgsql security definer set search_path = public as $$
declare n int := 0;
begin
  if not saqqa_wa_ok(p_secret) then raise exception 'denied' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_set, '{}')) <> 'object' then raise exception 'bad payload'; end if;
  insert into wa_kv (k, v, updated_at)
    select e.key, e.value #>> '{}', now() from jsonb_each(coalesce(p_set, '{}')) e
    where length(e.key) <= 300 and jsonb_typeof(e.value) = 'string'
  on conflict (k) do update set v = excluded.v, updated_at = now();
  get diagnostics n = row_count;
  if coalesce(array_length(p_del, 1), 0) > 0 then delete from wa_kv where k = any (p_del); end if;
  return n;
end $$;

create or replace function public.wa_outbox_claim(p_secret text)
returns table (id bigint, dedupe text, kind text, phone text, body text)
language plpgsql security definer set search_path = public as $$
begin
  if not saqqa_wa_ok(p_secret) then raise exception 'denied' using errcode = '42501'; end if;
  return query
    update wa_outbox o set claimed_at = now()
    where o.id in (
      select x.id from wa_outbox x
      where x.done_at is null and (x.claimed_at is null or x.claimed_at < now() - interval '10 minutes')
        and x.created_at > now() - interval '1 day'
      order by x.id limit 10 for update skip locked)
    returning o.id, o.dedupe, o.kind, o.phone, o.body;
end $$;

create or replace function public.wa_outbox_done(p_secret text, p_id bigint, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not saqqa_wa_ok(p_secret) then raise exception 'denied' using errcode = '42501'; end if;
  update wa_outbox set done_at = now(), result = left(p_status, 80) where id = p_id;
end $$;

revoke all on function public.wa_kv_all(text), public.wa_kv_put(text, jsonb, text[]),
  public.wa_outbox_claim(text), public.wa_outbox_done(text, bigint, text) from public;
grant execute on function public.wa_kv_all(text), public.wa_kv_put(text, jsonb, text[]),
  public.wa_outbox_claim(text), public.wa_outbox_done(text, bigint, text) to anon, authenticated;

-- ===================== التقرير اليومي (نفس حسابات buildDailyReportText في lib/wa.js) =====================
create or replace function public.saqqa_cairo_day(p text) returns date
language plpgsql immutable set search_path = public as $$
begin
  return (p::timestamptz at time zone 'Africa/Cairo')::date;
exception when others then return null;
end $$;

create or replace function public.saqqa_num(p text) returns numeric
language plpgsql immutable set search_path = public as $$
begin
  return coalesce(p::numeric, 0);
exception when others then return 0;
end $$;

create or replace function public.saqqa_fmt_money(n numeric) returns text
language sql immutable set search_path = public as $$
  select case when s like '%.00' then left(s, -3) else regexp_replace(s, '0$', '') end
  from (select to_char(round(coalesce(n, 0), 2), 'FM999999999999990.00') s) x
$$;

create or replace function public.saqqa_daily_report_text(p_day date default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  d date := coalesce(p_day, (now() at time zone 'Africa/Cairo')::date);
  s jsonb; cur text; co text;
  inv_count int; ret_count int; gross numeric; returns_total numeric; cash_inv numeric; refunds numeric;
  cash_pay numeric; exps numeric; sup_cash numeric; sup_back numeric; movement numeric;
  out_reps numeric; total_debt numeric; cl jsonb; diff numeric; drawer text; r text;
begin
  select data into s from settings where id = 'main';
  cur := coalesce(s->>'currency', 'ج.م');
  co := coalesce(s->>'companyName', 'السقا للأدوات المنزلية');

  select count(*) filter (where data->>'type' is distinct from 'مرتجع'),
         count(*) filter (where data->>'type' = 'مرتجع'),
         -- المبيعات من غير الرصيد السابق المرحّل (زي goodsRevenue في lib/accounting.js)
         coalesce(sum(greatest(0, round(saqqa_num(data#>>'{totals,net}') - greatest(0, saqqa_num(data#>>'{totals,prevBalance}')), 2)))
           filter (where data->>'type' is distinct from 'مرتجع'), 0),
         coalesce(sum(saqqa_num(data#>>'{totals,net}')) filter (where data->>'type' = 'مرتجع'), 0),
         coalesce(sum(saqqa_num(data#>>'{totals,paid}')) filter (where data->>'type' is distinct from 'مرتجع'
              and coalesce(data->>'payment', '') not in ('فيزا', 'محفظة إلكترونية')), 0),
         coalesce(sum(saqqa_num(data#>>'{totals,cashRefund}')) filter (where data->>'type' = 'مرتجع'), 0)
    into inv_count, ret_count, gross, returns_total, cash_inv, refunds
    from invoices where saqqa_cairo_day(data->>'date') = d;

  select coalesce(sum(saqqa_num(data->>'amount')), 0) into cash_pay from payments
    where saqqa_cairo_day(data->>'date') = d and coalesce(nullif(data->>'method', ''), 'نقدي') = 'نقدي';
  select coalesce(sum(saqqa_num(data->>'amount')), 0) into exps from expenses
    where saqqa_cairo_day(data->>'date') = d and coalesce(nullif(data->>'method', ''), 'نقدي') = 'نقدي';
  select coalesce(sum(saqqa_num(data#>>'{totals,paid}')) filter (where coalesce(nullif(data->>'kind', ''), 'شراء') = 'شراء'), 0)
       + coalesce(sum(saqqa_num(data->>'amount')) filter (where data->>'kind' = 'دفع' and coalesce(nullif(data->>'method', ''), 'نقدي') = 'نقدي'), 0),
         coalesce(sum(saqqa_num(data->>'cashBack')) filter (where data->>'kind' = 'مرتجع'), 0)
    into sup_cash, sup_back
    from purchases where saqqa_cairo_day(data->>'date') = d;

  movement := cash_inv + cash_pay + sup_back - exps - sup_cash - refunds;

  select coalesce(sum(saqqa_num(data#>>'{totals,remaining}')) filter (where coalesce(data->>'rep', '') <> '' and saqqa_num(data#>>'{totals,remaining}') > 0), 0),
         coalesce(sum(greatest(0, saqqa_num(data#>>'{totals,remaining}'))) filter (where data->>'type' is distinct from 'مرتجع'), 0)
    into out_reps, total_debt from invoices;

  select data into cl from daycloses where data->>'day' = to_char(d, 'YYYY-MM-DD') limit 1;
  if cl is not null and cl ? 'actual' and jsonb_typeof(cl->'actual') <> 'null' then
    diff := saqqa_num(cl->>'diff');
    drawer := '🔒 اتقفلت اليومية: المفروض ' || saqqa_fmt_money(saqqa_num(cl->>'expected')) || ' ' || cur
      || ' — الفعلي ' || saqqa_fmt_money(saqqa_num(cl->>'actual')) || ' ' || cur || E'\n'
      || case when diff = 0 then E'✅ الدرج مظبوط\n'
              when diff < 0 then '⚠️ عجز ' || saqqa_fmt_money(abs(diff)) || ' ' || cur || E'\n'
              else '💰 زيادة ' || saqqa_fmt_money(diff) || ' ' || cur || E'\n' end;
  else
    drawer := '🧮 حركة كاش الدرج النهاردة: ' || saqqa_fmt_money(movement) || ' ' || cur || E'\n⏳ لسه ماتعملش إقفال يومية\n';
  end if;

  r := '📊 تقرير يوم ' || to_char(d, 'YYYY-MM-DD') || ' — ' || co || E'\n'
    || E'━━━━━━━━━━━━━━\n'
    || '🧾 المبيعات: ' || saqqa_fmt_money(gross) || ' ' || cur || ' (' || inv_count || E' فاتورة)\n'
    || case when returns_total <> 0 then '↩️ المرتجعات: ' || saqqa_fmt_money(returns_total) || ' ' || cur || ' (' || ret_count || E')\n' else '' end
    || case when returns_total <> 0 then '📈 صافي المبيعات: ' || saqqa_fmt_money(gross - returns_total) || ' ' || cur || E'\n' else '' end
    || '💵 كاش من الفواتير: ' || saqqa_fmt_money(cash_inv) || ' ' || cur || E'\n'
    || case when cash_pay <> 0 then '💵 تحصيل سندات: ' || saqqa_fmt_money(cash_pay) || ' ' || cur || E'\n' else '' end
    || case when refunds <> 0 then '↩️ اترد للعملاء كاش: ' || saqqa_fmt_money(refunds) || ' ' || cur || E'\n' else '' end
    || case when exps <> 0 then '💸 المصاريف: ' || saqqa_fmt_money(exps) || ' ' || cur || E'\n' else '' end
    || case when sup_cash <> 0 then '🚚 مدفوع للموردين: ' || saqqa_fmt_money(sup_cash) || ' ' || cur || E'\n' else '' end
    || case when sup_back <> 0 then '🚚 راجع من موردين: ' || saqqa_fmt_money(sup_back) || ' ' || cur || E'\n' else '' end
    || E'━━━━━━━━━━━━━━\n'
    || drawer
    || case when out_reps <> 0 then '🛵 فلوس برة مع المندوبين: ' || saqqa_fmt_money(out_reps) || ' ' || cur || E'\n' else '' end
    || '📕 إجمالي مديونيات العملاء: ' || saqqa_fmt_money(total_debt) || ' ' || cur;
  return r;
end $$;
revoke all on function public.saqqa_daily_report_text(date) from public, anon, authenticated;

-- معاينة للأدمن من صفحة الواتساب (لازم جلسة موظف)
create or replace function public.saqqa_daily_report_preview() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not saqqa_is_staff() then raise exception 'denied' using errcode = '42501'; end if;
  return saqqa_daily_report_text(null);
end $$;
revoke all on function public.saqqa_daily_report_preview() from public, anon;
grant execute on function public.saqqa_daily_report_preview() to authenticated;

-- ===================== المجدول =====================
create or replace function public.saqqa_wa_tick() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  s jsonb; now_c timestamp := now() at time zone 'Africa/Cairo'; d date := (now() at time zone 'Africa/Cairo')::date;
  gw text; phone text; out text := '';
begin
  select data into s from settings where id = 'main';
  if s is null then return 'no settings'; end if;

  -- 1) التقرير اليومي من السيرفر (مرة واحدة في اليوم بعد الساعة المحددة)
  phone := nullif(trim(coalesce(s#>>'{alerts,adminPhone}', '')), '');
  if coalesce((s#>>'{dailyReport,enabled}')::boolean, false)
     and coalesce((s#>>'{dailyReport,server}')::boolean, false)
     and phone is not null
     and extract(hour from now_c) >= coalesce(nullif(s#>>'{dailyReport,hour}', '')::int, 21) then
    insert into wa_outbox (dedupe, kind, phone, body)
      values ('daily:' || d, 'report', phone, saqqa_daily_report_text(d))
      on conflict (dedupe) do nothing;
    if found then out := out || 'report queued; '; end if;
  end if;

  -- 2) Render المجاني بينام بعد 15 دقيقة من غير طلبات — نصحّيه وقت الشغل (7 الصبح لـ 12 بالليل)
  gw := rtrim(coalesce(s#>>'{wa,gatewayUrl}', ''), '/');
  -- الرابط من الإعدادات، فبنقبل دومين Render بس عشان محدش يستخدم السيرفر يكلم عناوين تانية
  if gw ~ '^https://[a-z0-9-]+\.onrender\.com$' and extract(hour from now_c) >= 7 then
    perform net.http_get(gw || '/healthz', timeout_milliseconds := 30000);
    out := out || 'ping; ';
  end if;

  delete from wa_outbox where created_at < now() - interval '30 days';
  return coalesce(nullif(out, ''), 'idle');
end $$;
revoke all on function public.saqqa_wa_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'saqqa-wa-tick';
select cron.schedule('saqqa-wa-tick', '*/5 * * * *', $$select public.saqqa_wa_tick()$$);
