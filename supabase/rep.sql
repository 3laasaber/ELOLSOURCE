-- تطبيق المندوب: كل مندوب بتوكنه بيشوف شغله هو بس (بعد security.sql)
-- آمن يتشغّل أكتر من مرة. مفيش جداول جديدة ولا أي بيانات بتتغير.

-- الفواتير والطلبات بتتدوّر باسم المندوب والعميل — من غير الفهارس دي كل فتحة للتطبيق بتقرا الجدول كله
create index if not exists invoices_rep_idx on public.invoices ((data->>'rep')) where coalesce(data->>'rep', '') <> '';
create index if not exists invoices_customer_idx on public.invoices ((data->'customer'->>'name'));
create index if not exists payments_customer_idx on public.payments ((data->>'customerName'));
create index if not exists store_orders_rep_idx on public.store_orders ((data->>'rep')) where coalesce(data->>'rep', '') <> '';

-- رقم من json من غير ما يقع لو القيمة فاضية أو كلام
create or replace function public.saqqa_num(j jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(j) = 'number' then (j #>> '{}')::numeric
              when jsonb_typeof(j) = 'string' and (j #>> '{}') ~ '^-?[0-9]{1,15}(\.[0-9]{1,10})?$' then (j #>> '{}')::numeric
              else 0 end;
$$;

-- كل اللي شاشة المندوب محتاجاه في طلب واحد: طلباته وتحصيله، فواتيره اللي لسه بره، مبيعات الشهر، وعملاءه بحسابهم
create or replace function public.saqqa_rep_home(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t public.saqqa_tokens;
  m0 text := to_char((date_trunc('month', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS');
  orders jsonb; held jsonb; open_inv jsonb; mon jsonb; cust jsonb;
begin
  t := public.saqqa_token_row(p_token);
  if t.token_hash is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if t.role <> 'rep' or t.name = '' then
    return jsonb_build_object('ok', true, 'role', t.role, 'name', t.name);
  end if;

  select coalesce(jsonb_agg(x order by x->>'createdAt' desc), '[]'::jsonb) into orders from (
    select jsonb_strip_nulls(jsonb_build_object('id', id, 'kind', data->'kind', 'status', data->'status',
      'name', data->'trader'->'name', 'phone', data->'trader'->'phone', 'total', data->'total',
      'count', jsonb_array_length(case when jsonb_typeof(data->'items') = 'array' then data->'items' else '[]'::jsonb end),
      'createdAt', data->'createdAt', 'notes', data->'notes', 'method', data->'method',
      'review', case when data->'review'->>'open' = 'true' then data->'review'->'reason' end)) x
    from public.store_orders where data->>'rep' = t.name and coalesce(data->>'rep', '') <> ''
    order by data->>'createdAt' desc nulls last limit 80) s;

  -- الفلوس اللي معاه: التحصيل النقدي اللي الكاشير لسه ماعملوش سند
  select jsonb_build_object('sum', coalesce(sum(public.saqqa_num(data->'total')), 0), 'count', count(*)) into held
    from public.store_orders
   where data->>'rep' = t.name and coalesce(data->>'rep', '') <> '' and data->>'kind' = 'تحصيل'
     and data->>'status' = 'جديد' and coalesce(data->>'method', 'نقدي') = 'نقدي';

  select jsonb_build_object(
      'sum', coalesce(sum(left_), 0), 'count', count(*),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', id, 'number', number, 'customer', customer, 'date', date, 'net', net, 'remaining', left_)
        order by date) filter (where rn <= 100), '[]'::jsonb)) into open_inv from (
    select id, data->'number' number, data->'customer'->>'name' customer, data->>'date' date,
           public.saqqa_num(data->'totals'->'net') net, public.saqqa_num(data->'totals'->'remaining') left_,
           row_number() over (order by data->>'date') rn
      from public.invoices
     where data->>'rep' = t.name and coalesce(data->>'rep', '') <> '' and coalesce(data->>'type', '') <> 'مرتجع'
       and public.saqqa_num(data->'totals'->'remaining') > 0) s;

  -- مبيعات الشهر: من غير الأرصدة المرحّلة، وبعد خصم المرتجع (زي صفحة الموظفين)
  select jsonb_build_object(
      'sales', coalesce(sum(case when ret then -greatest(net, 0) else greatest(net - greatest(prev, 0), 0) end), 0),
      'count', count(*) filter (where not ret)) into mon from (
    select i.data->>'type' = 'مرتجع' ret, public.saqqa_num(i.data->'totals'->'net') net, public.saqqa_num(i.data->'totals'->'prevBalance') prev
      from public.invoices i left join public.invoices src on i.data->>'type' = 'مرتجع' and src.id = i.data->>'refId'
     where i.data->>'date' >= m0
       and case when src.id is not null then src.data->>'rep' else i.data->>'rep' end = t.name) s;

  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'debt', debt, 'last', last) order by debt desc, name), '[]'::jsonb) into cust from (
    select n.name, coalesce(sum(greatest(public.saqqa_num(i.data->'totals'->'remaining'), 0)), 0) debt, max(i.data->>'date') last
      from (select data->'customer'->>'name' name from public.invoices where data->>'rep' = t.name and coalesce(data->>'rep', '') <> ''
            union
            select data->'trader'->>'name' from public.store_orders where data->>'rep' = t.name and coalesce(data->>'rep', '') <> '') n
      left join public.invoices i on i.data->'customer'->>'name' = n.name and coalesce(i.data->>'type', '') <> 'مرتجع'
     where coalesce(n.name, '') not in ('', 'عميل نقدي', 'نقدي')
     group by n.name order by debt desc, n.name limit 400) s;

  return jsonb_build_object('ok', true, 'role', t.role, 'name', t.name, 'orders', orders, 'held', held,
    'open', open_inv, 'month', mon, 'customers', cust);
end $$;

-- طلب واحد بأصنافه (بتاع المندوب نفسه بس) — للتفاصيل و"كرّر الطلب"
create or replace function public.saqqa_rep_order(p_token text, p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select o.data || jsonb_build_object('id', o.id)
    from (select (public.saqqa_token_row(p_token)).*) t
    join public.store_orders o on o.id = p_id and o.data->>'rep' = t.name
   where t.role = 'rep' and t.name <> '';
$$;

-- طلب/تحصيل من المندوب: الاسم بييجي من توكنه مش من الموبايل — محدش يقدر يبعت باسم غيره
create or replace function public.saqqa_rep_submit(p_token text, p_row jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.saqqa_tokens; rid text; row jsonb; got jsonb;
  ts text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  t := public.saqqa_token_row(p_token);
  if t.token_hash is null then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  if jsonb_typeof(p_row) is distinct from 'object' or length(p_row::text) > 300000 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  rid := coalesce(p_row->>'id', '');
  if rid = '' or length(rid) > 80 or coalesce(p_row->'trader'->>'name', '') = '' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if p_row->>'kind' = 'تحصيل' then
    if not (public.saqqa_num(p_row->'total') > 0) then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  elsif jsonb_typeof(p_row->'items') is distinct from 'array' or jsonb_array_length(p_row->'items') = 0 then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  row := (p_row - 'review' - 'repVerified') || jsonb_build_object('id', rid, 'status', 'جديد', 'createdAt', ts,
    'rep', t.name, 'source', 'مندوب', 'repVerified', t.role = 'rep');
  insert into public.store_orders (id, data, updated_at) values (rid, row, now()) on conflict (id) do nothing;
  select data into got from public.store_orders where id = rid;
  if got->>'rep' is distinct from t.name then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  return jsonb_build_object('ok', true, 'row', got);
end $$;

-- المندوب يلغي طلبه طول ما الكاشير لسه مالمسوش
create or replace function public.saqqa_rep_cancel(p_token text, p_id text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.saqqa_tokens; n int;
begin
  t := public.saqqa_token_row(p_token);
  if t.token_hash is null or t.role <> 'rep' or t.name = '' then return jsonb_build_object('ok', false, 'error', 'auth'); end if;
  update public.store_orders
     set data = data || jsonb_build_object('status', 'لغاه المندوب', 'updated_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
         updated_at = now()
   where id = p_id and data->>'rep' = t.name and data->>'status' = 'جديد';
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n = 1, 'error', case when n = 1 then null else 'late' end);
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

revoke execute on function public.saqqa_num(jsonb) from public, anon, authenticated;
revoke execute on function public.saqqa_rep_home(text) from public;
revoke execute on function public.saqqa_rep_order(text, text) from public;
revoke execute on function public.saqqa_rep_submit(text, jsonb) from public;
revoke execute on function public.saqqa_rep_cancel(text, text) from public;
revoke execute on function public.saqqa_rep_account(text, text) from public;
grant execute on function public.saqqa_rep_home(text) to anon, authenticated;
grant execute on function public.saqqa_rep_order(text, text) to anon, authenticated;
grant execute on function public.saqqa_rep_submit(text, jsonb) to anon, authenticated;
grant execute on function public.saqqa_rep_cancel(text, text) to anon, authenticated;
grant execute on function public.saqqa_rep_account(text, text) to anon, authenticated;
