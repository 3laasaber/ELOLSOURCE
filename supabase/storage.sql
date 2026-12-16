-- صور الأصناف كملفات على Supabase Storage بدل ما تبقى جوه بيانات الصنف (base64)
-- القراية للكل (لينك عام — المتجر والكتالوج)، والرفع والمسح لجلسة الموظفين بس. يتشغل بعد security.sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "saqqa staff upload" on storage.objects;
drop policy if exists "saqqa staff update" on storage.objects;
drop policy if exists "saqqa staff delete" on storage.objects;
create policy "saqqa staff upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'products' and (select public.saqqa_is_staff()));
create policy "saqqa staff update" on storage.objects for update to authenticated
  using (bucket_id = 'products' and (select public.saqqa_is_staff()))
  with check (bucket_id = 'products' and (select public.saqqa_is_staff()));
create policy "saqqa staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'products' and (select public.saqqa_is_staff()));
