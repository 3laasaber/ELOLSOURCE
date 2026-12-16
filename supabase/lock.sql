-- قفل البيانات: الجداول بتسمح بس لجلسة الموظفين (اللي بتيجي بعد دخول صح على السيرفر)
-- المفتاح العام لوحده مايقدرش يقرا ولا يكتب حاجة — الصفحات العامة بتشتغل بدوال security.sql.
-- يتشغل بعد security.sql وبعد ما الأدمن يدخل مرة على النسخة الجديدة (كلمات السر اتنقلت للسيرفر).
-- للرجوع في الطوارئ: unlock.sql
do $$
declare t text;
begin
  if not exists (select 1 from public.saqqa_creds where role = 'admin') then
    raise exception 'كلمات السر لسه ما اتنقلتش للسيرفر — مش هنقفل';
  end if;
  if not exists (select 1 from public.saqqa_config where key = 'staff_uid') then
    raise exception 'مستخدم الموظفين مش موجود';
  end if;
  foreach t in array array['products','customers','invoices','payments','expenses','suppliers','purchases',
                           'stocktakes','daycloses','audit','settings','store_orders','quotes'] loop
    execute format('drop policy if exists %I on public.%I', 'allow all ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'staff ' || t, t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.saqqa_is_staff())) with check ((select public.saqqa_is_staff()))', 'staff ' || t, t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
revoke execute on function public.saqqa_changes() from public, anon;
grant execute on function public.saqqa_changes() to authenticated;
insert into public.saqqa_config (key, value) values ('locked', '1')
on conflict (key) do update set value = excluded.value;
