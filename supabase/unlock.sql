-- طوارئ: فتح الجداول تاني للمفتاح العام (زي الأول) — استخدمه بس لو الأجهزة وقفت مزامنة ومحتاج حل سريع
do $$
declare t text;
begin
  foreach t in array array['products','customers','invoices','payments','expenses','suppliers','purchases',
                           'stocktakes','daycloses','audit','settings','store_orders','quotes'] loop
    execute format('drop policy if exists %I on public.%I', 'staff ' || t, t);
    execute format('drop policy if exists %I on public.%I', 'allow all ' || t, t);
    execute format('create policy %I on public.%I for all using (true) with check (true)', 'allow all ' || t, t);
    execute format('grant select, insert, update, delete on public.%I to anon', t);
  end loop;
end $$;
grant execute on function public.saqqa_changes() to anon, authenticated;
update public.saqqa_config set value = '0' where key = 'locked';
