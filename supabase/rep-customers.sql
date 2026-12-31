-- Run once after security.sql and lock.sql, before publishing the UI.
begin;
do $$ begin
 if not exists(select 1 from public.saqqa_config where key='locked' and value='1')
 or has_table_privilege('anon','public.customers','SELECT')
 or has_table_privilege('anon','public.invoices','SELECT')
 or has_table_privilege('anon','public.payments','SELECT')
 then raise exception 'Apply lock.sql first'; end if;
end $$;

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

  end if;
  return null;
end $$;

create or replace function public.saqqa_pub_ids(p_table text, p_token text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_table = 'products' then
    return coalesce((select jsonb_agg(id) from public.products), '[]'::jsonb);

  end if;
  return null;
end $$;

create or replace function public.saqqa_rep_account(p_token text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Legacy name-only API is disabled. See rep-customers.sql.
  return null;
end $$;

create or replace function public.saqqa_submit_order(p_row jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare rid text; row jsonb; ts text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if jsonb_typeof(p_row) <> 'object' or length(p_row::text) > 300000 then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  if p_row->>'source' = 'مندوب' or p_row->>'kind' = 'تحصيل' or nullif(p_row->>'rep','') is not null then
    return jsonb_build_object('ok',false,'error','scope');
  end if;
  rid := coalesce(nullif(p_row->>'id', ''), gen_random_uuid()::text);
  if length(rid) > 80 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  row := (p_row - 'review') || jsonb_build_object('id', rid, 'status', 'جديد', 'createdAt', ts);
  insert into public.store_orders (id, data, updated_at) values (rid, row, now()) on conflict (id) do nothing;
  return jsonb_build_object('ok', true, 'row', row);
end $$;

create table if not exists public.saqqa_rep_customers (
 customer_id text primary key references public.customers(id) on delete cascade,
 rep_id text not null references public.saqqa_creds(id) on delete cascade
);
alter table public.saqqa_rep_customers enable row level security;
revoke all on public.saqqa_rep_customers from public, anon, authenticated;
create index if not exists saqqa_rep_customers_by_rep on public.saqqa_rep_customers(rep_id);

-- A batch is atomic. Never overwrite another admin's concurrent transfer.
create or replace function public.saqqa_assign_customers(p_admin_password text, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare err text; ch jsonb; old_rep text;
begin
 err := public.saqqa_admin_ok(p_admin_password);
 if err is not null then return jsonb_build_object('error',err); end if;
 if jsonb_typeof(p_changes) is distinct from 'array' then raise exception 'invalid batch'; end if;
 for ch in select value from jsonb_array_elements(p_changes) order by value->>'id' loop
   perform 1 from public.customers where id=ch->>'id' for update;
   if not found then raise exception 'customer changed'; end if;
   select rep_id into old_rep from public.saqqa_rep_customers where customer_id=ch->>'id';
   if old_rep is distinct from nullif(ch->>'before','') then raise exception 'assignment changed'; end if;
   if ch->>'after' = '' then
     delete from public.saqqa_rep_customers where customer_id=ch->>'id';
   else
     perform 1 from public.saqqa_creds where id=ch->>'after' and role='rep' for share;
     if not found then raise exception 'unknown rep'; end if;
     insert into public.saqqa_rep_customers values (ch->>'id',ch->>'after')
       on conflict(customer_id) do update set rep_id=excluded.rep_id;
   end if;
 end loop;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.saqqa_assignment_list() returns jsonb
language sql stable security definer set search_path='' as $$
 select case when public.saqqa_is_staff() then coalesce(jsonb_agg(jsonb_build_object(
 'id',c.id,'name',c.data->>'name','phone',c.data->>'phone','address',c.data->>'address',
 'owner',coalesce(a.rep_id,'')) order by c.data->>'name',c.id),'[]') end
 from public.customers c left join public.saqqa_rep_customers a on a.customer_id=c.id;
$$;

create or replace function public.saqqa_scope(p_token text)
returns table(rep_id text, rep_name text, customer_id text, customer_data jsonb)
language sql stable security definer set search_path='' as $$
 select r.id,r.name,c.id,c.data from public.saqqa_token_row(p_token) t
 join public.saqqa_creds r on r.id=t.cred_id and r.role='rep' and t.role='rep'
 left join public.saqqa_rep_customers a on a.rep_id=r.id
 left join public.customers c on c.id=a.customer_id;
$$;
revoke all on function public.saqqa_scope(text) from public,anon,authenticated;

create or replace function public.saqqa_my_customers(p_token text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('repId',rep_id,'customers',coalesce(jsonb_agg(jsonb_build_object(
 'id',customer_id,'name',customer_data->>'name','phone',customer_data->>'phone',
 'priceType',customer_data->>'priceType') order by customer_data->>'name',customer_id)
 filter(where customer_id is not null),'[]')) from public.saqqa_scope(p_token) group by rep_id;
$$;

-- Pin each unique legacy name to the customer known at migration time.
-- No FK cascade here: deleting and recreating a name must not move its history.
create table if not exists public.saqqa_legacy_customer_names (
 name text primary key, customer_id text
);
alter table public.saqqa_legacy_customer_names enable row level security;
revoke all on public.saqqa_legacy_customer_names from public,anon,authenticated;
insert into public.saqqa_legacy_customer_names(name,customer_id)
 select trim(data->>'name'),case when count(*)=1 then min(id) end
 from public.customers where nullif(trim(data->>'name'),'') is not null
 group by trim(data->>'name') on conflict(name) do nothing;

-- Historical documents only have names. Never combine homonyms or anonymous cash accounts.
create or replace function public.saqqa_my_statement(p_token text,p_customer_id text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare nm text;
begin
 select customer_data->>'name' into nm from public.saqqa_scope(p_token) where customer_id=p_customer_id;
 if nullif(trim(nm),'') is null then return null; end if;
 if trim(nm) in ('عميل نقدي','نقدي') or
   exists(select 1 from public.saqqa_legacy_customer_names where name=trim(nm) and customer_id is distinct from p_customer_id) or
   (select count(*) from public.customers where trim(data->>'name')=trim(nm))<>1
 then return jsonb_build_object('error','ambiguous'); end if;
 return jsonb_build_object('name',nm,
 'invoices',coalesce((select jsonb_agg(jsonb_build_object(
   'number',data->'number','date',data->'date','dueDate',data->'dueDate','type',data->'type',
   'settledInto',data->'settledInto','net',data#>'{totals,net}','paid',data#>'{totals,paid}',
   'remaining',data#>'{totals,remaining}','previous',data#>'{totals,prevBalance}',
   'items',coalesce((select jsonb_agg(jsonb_build_object('name',it->'name','qty',it->'qty',
      'price',it->'price','total',it->'total','unit',it->'unit'))
      from jsonb_array_elements(nullif(data->'items','null')) it),'[]'))
   order by data->>'date' desc,id)
   from public.invoices where (data#>>'{customer,id}'=p_customer_id or
     (nullif(data#>>'{customer,id}','') is null and data#>>'{customer,name}'=nm))),'[]'),
 'payments',coalesce((select jsonb_agg(jsonb_build_object('number',data->'number',
   'date',data->'date','amount',data->'amount','debtAfter',data->'debtAfter') order by data->>'date' desc,id)
   from public.payments where data->>'customerId'=p_customer_id or
     (nullif(data->>'customerId','') is null and data->>'customerName'=nm)),'[]'));
end $$;

create or replace function public.saqqa_my_order(p_token text,p_row jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s record; rid text:=p_row->>'id'; doc jsonb;
begin
 select * into s from public.saqqa_scope(p_token)
 where customer_id=p_row->>'customerId' and rep_id=p_row->>'repId';
 if not found or nullif(rid,'') is null or length(rid)>80 or length(p_row::text)>300000
 or (s.customer_data->>'name') is distinct from (p_row#>>'{trader,name}')
 or (select count(*) from public.customers where trim(data->>'name')=trim(s.customer_data->>'name'))<>1
 then return jsonb_build_object('error','scope'); end if;
 doc := jsonb_build_object('id',rid,'customerId',s.customer_id,'repId',s.rep_id,'rep',s.rep_name,
   'trader',jsonb_build_object('name',s.customer_data->>'name','phone',s.customer_data->>'phone'),
   'source','مندوب','kind',p_row->'kind','items',p_row->'items','total',p_row->'total','notes',p_row->'notes',
   'status','جديد','createdAt',now());
 insert into public.store_orders(id,data,updated_at) values(rid,doc,now()) on conflict(id) do nothing;
 return jsonb_build_object('ok',true);
end $$;

revoke all on function public.saqqa_assign_customers(text,jsonb),public.saqqa_assignment_list() from public,anon;
grant execute on function public.saqqa_assign_customers(text,jsonb),public.saqqa_assignment_list() to authenticated;
revoke all on function public.saqqa_my_customers(text),public.saqqa_my_statement(text,text),public.saqqa_my_order(text,jsonb) from public;
grant execute on function public.saqqa_my_customers(text),public.saqqa_my_statement(text,text),public.saqqa_my_order(text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
