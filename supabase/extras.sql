-- جدول الشيكات والأقساط والموظفين والمرتبات (extras) — يتشغل بعد security.sql وبعد schema.sql
-- مقفول من أول يوم: جلسة الموظفين بس تقرا وتكتب. المفتاح العام بيشوف صفر صف ومايقدرش يكتب.
-- (سايبين صلاحية select لـanon عشان saqqa_changes ماترجعش خطأ — الـRLS بيخفي كل الصفوف)
alter table public.extras enable row level security;
drop policy if exists "allow all extras" on public.extras;
drop policy if exists "staff extras" on public.extras;
create policy "staff extras" on public.extras for all to authenticated
  using ((select public.saqqa_is_staff())) with check ((select public.saqqa_is_staff()));
revoke insert, update, delete, truncate on public.extras from anon;
grant select on public.extras to anon;
grant select, insert, update, delete on public.extras to authenticated;
