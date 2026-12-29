-- نسخ احتياطية يومية على السيرفر (من غير ما حد يفتكر)
-- كل يوم الساعة ٣:١٥ الفجر (بتوقيت مصر) نسخة كاملة من كل الجداول — بنفس شكل ملف "نزّل نسخة"
-- عشان تترجع من صفحة الإعدادات عادي. بنحتفظ بآخر ٧ نسخ بس.
-- الجدول مقفول: الأدمن بس يقدر ينزّل نسخة (بكلمة سره) — يتشغل بعد security.sql

create table if not exists public.saqqa_backups (
  id bigserial primary key,
  taken_at timestamptz not null default now(),
  kind text not null default 'يومية',
  counts jsonb,
  size_bytes int,
  data jsonb not null
);
alter table public.saqqa_backups enable row level security;
revoke all on public.saqqa_backups from anon, authenticated;

create or replace function public.saqqa_backup_now(p_kind text default 'يومية') returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb := jsonb_build_object('exported_at', now(), 'app', 'saqqa', 'version', 2, 'source', 'server');
        t text; rows jsonb; c jsonb := '{}'::jsonb; nid bigint;
begin
  foreach t in array array['products','customers','invoices','payments','expenses','suppliers','purchases',
                           'quotes','stocktakes','daycloses','audit','extras'] loop
    execute format('select coalesce(jsonb_agg(data || jsonb_build_object(''id'', id)), ''[]''::jsonb) from public.%I', t) into rows;
    d := d || jsonb_build_object(t, rows);
    c := c || jsonb_build_object(t, jsonb_array_length(rows));
  end loop;
  d := d || jsonb_build_object('settings', (select data from public.settings where id = 'main'));
  insert into public.saqqa_backups (kind, counts, size_bytes, data) values (p_kind, c, octet_length(d::text), d)
  returning id into nid;
  delete from public.saqqa_backups where id not in (select id from public.saqqa_backups order by taken_at desc limit 7);
  return nid;
end $$;

-- القايمة (من غير البيانات) — لأي جهاز موظفين
create or replace function public.saqqa_backup_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.saqqa_is_staff() then coalesce(
    (select jsonb_agg(jsonb_build_object('id', id, 'taken_at', taken_at, 'kind', kind, 'counts', counts, 'size', size_bytes) order by taken_at desc)
       from public.saqqa_backups), '[]'::jsonb) end;
$$;

-- تنزيل نسخة — بكلمة سر الأدمن
create or replace function public.saqqa_backup_get(p_id bigint, p_admin_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare e text;
begin
  e := public.saqqa_admin_ok(p_admin_password);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  return jsonb_build_object('ok', true, 'data', (select data from public.saqqa_backups where id = p_id));
end $$;

-- نسخة دلوقتي (قبل تعديل كبير مثلاً) — بكلمة سر الأدمن، ومش أكتر من مرة كل ٥ دقايق
create or replace function public.saqqa_backup_take(p_admin_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare e text; nid bigint;
begin
  e := public.saqqa_admin_ok(p_admin_password);
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if exists (select 1 from public.saqqa_backups where taken_at > now() - interval '5 minutes') then
    return jsonb_build_object('ok', false, 'error', 'recent');
  end if;
  nid := public.saqqa_backup_now('يدوية');
  return jsonb_build_object('ok', true, 'id', nid);
end $$;

revoke execute on function public.saqqa_backup_now(text) from public, anon, authenticated;
revoke execute on function public.saqqa_backup_list() from public, anon;
revoke execute on function public.saqqa_backup_get(bigint, text) from public, anon;
revoke execute on function public.saqqa_backup_take(text) from public, anon;
grant execute on function public.saqqa_backup_list() to authenticated;
grant execute on function public.saqqa_backup_get(bigint, text) to authenticated;
grant execute on function public.saqqa_backup_take(text) to authenticated;

-- الجدولة: كل يوم ١:١٥ UTC = ٣:١٥ الفجر بتوقيت مصر
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule('saqqa-daily-backup') where exists (select 1 from cron.job where jobname = 'saqqa-daily-backup');
  perform cron.schedule('saqqa-daily-backup', '15 1 * * *', 'select public.saqqa_backup_now()');
exception when others then raise notice 'pg_cron مش متاح: %', sqlerrm;
end $$;
