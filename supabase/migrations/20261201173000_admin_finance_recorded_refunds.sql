begin;
set local lock_timeout = '5s';

alter table public.orders
  add column receipt_amount numeric,
  add column receipt_method text,
  add column refunded_at timestamptz;

-- Current paid status is evidence of a registered receipt. Do not infer an
-- amount or timestamp for already-refunded rows with no preserved receipt.
update public.orders set receipt_amount=total_amount, receipt_method=payment_method
where payment_status='paid';

create function private.track_order_receipt()
returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op='INSERT' then
    if new.payment_status='refunded' then
      raise exception using errcode='22023', message='O pedido precisa ter um pagamento registrado antes do estorno.';
    end if;
    new.receipt_amount := case when new.payment_status='paid' then new.total_amount end;
    new.receipt_method := case when new.payment_status='paid' then new.payment_method end;
    new.paid_at := case when new.payment_status='paid' then clock_timestamp() end;
    new.refunded_at := null;
    return new;
  end if;

  new.receipt_amount := old.receipt_amount;
  new.receipt_method := old.receipt_method;
  new.paid_at := old.paid_at;
  new.refunded_at := old.refunded_at;
  if new.payment_status is not distinct from old.payment_status then return new; end if;

  if new.payment_status='refunded' then
    if old.payment_status<>'paid' or old.receipt_amount is null then
      raise exception using errcode='22023', message='O pedido precisa ter um pagamento registrado antes do estorno.';
    end if;
    new.refunded_at := greatest(clock_timestamp(), old.paid_at);
  elsif old.payment_status in ('paid','refunded') then
    raise exception using errcode='22023', message='Use Estornado para devolver um pagamento. Um estorno registrado não pode ser reaberto.';
  elsif new.payment_status='paid' then
    new.receipt_amount := new.total_amount;
    new.receipt_method := new.payment_method;
    new.paid_at := clock_timestamp();
  end if;
  return new;
end;
$fn$;

revoke all on function private.track_order_receipt() from public, anon, authenticated, service_role;
create trigger orders_track_registered_receipt before insert or update on public.orders
for each row execute function private.track_order_receipt();

create index orders_admin_history_idx on public.orders (created_at desc, id desc);

create or replace function public.admin_finance_summary()
returns jsonb language plpgsql stable set search_path = '' as $fn$
declare result jsonb;
begin
  if auth.uid() is null or private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;

  with totals as (
    select grouping(receipt_method) as is_total, receipt_method as payment_method,
      count(*) as orders_total,
      count(*) filter (where status in ('confirmed','preparing','out_for_delivery','completed')) as orders_confirmed,
      count(*) filter (where status='completed') as orders_completed,
      count(*) filter (where status='cancelled') as orders_cancelled,
      count(*) filter (where payment_status='paid') as orders_paid,
      count(*) filter (where payment_status='refunded' and receipt_amount is not null) as orders_refunded,
      count(*) filter (where payment_status='refunded' and receipt_amount is null) as refunds_without_evidence,
      count(*) filter (where payment_status='pending' and status<>'cancelled') as orders_pending,
      coalesce(sum(receipt_amount),0) as revenue_gross,
      coalesce(sum(receipt_amount) filter (where payment_status='refunded'),0) as refunds_total,
      coalesce(sum(receipt_amount) filter (where payment_status='paid'),0) as revenue_paid,
      coalesce(sum(total_amount) filter (where status<>'cancelled'),0) as sales_total,
      coalesce(sum(total_amount) filter (where payment_status='pending' and status<>'cancelled'),0) as pending_amount,
      coalesce(sum(discount_amount) filter (where status<>'cancelled'),0) as discounts_total,
      coalesce(sum(total_amount) filter (where sales_channel='whatsapp' and status<>'cancelled'),0) as whatsapp_sales,
      coalesce(sum(total_amount) filter (where sales_channel='online' and status<>'cancelled'),0) as online_sales
    from public.orders
    group by grouping sets ((), (receipt_method))
  )
  select (to_jsonb(t) - 'is_total' - 'payment_method' - 'orders_refunded') ||
    jsonb_build_object('payment_methods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method',m.payment_method,'orders',m.orders_paid,'amount',m.revenue_paid,
        'gross',m.revenue_gross,'refunds',m.refunds_total
      ) order by m.payment_method)
      from totals m where m.is_total=0 and m.orders_paid+m.orders_refunded>0
    ),'[]'::jsonb))
  into result from totals t where t.is_total=1;

  return result;
end;
$fn$;


-- One statement/snapshot for cards, methods, chart and the current result page.
create function public.admin_order_dashboard(
  p_search text default '', p_filter text default 'all',
  p_before_at timestamptz default null, p_before_id uuid default null
)
returns jsonb language plpgsql stable set search_path='' as $fn$
declare
  term text := lower(btrim(coalesce(p_search,'')));
  phone_digits text := regexp_replace(term,'[^0-9]','','g');
  result jsonb;
begin
  if auth.uid() is null or private.is_admin() is not true then
    raise exception using errcode='42501', message='Acesso não autorizado para esta sessão.';
  end if;
  if length(term)>120 or p_filter is null or p_filter not in ('all','paid','pending','cancelled')
      or (p_before_at is null)<>(p_before_id is null) then
    raise exception using errcode='22023', message='Filtros de pedidos inválidos.';
  end if;

  with recent as (
    select status,payment_status from public.orders order by created_at desc,id desc limit 250
  ), matching as materialized (
    select o.* from public.orders o
    where (p_before_at is null or (o.created_at,o.id)<(p_before_at,p_before_id))
      and (p_filter='all' or (p_filter='cancelled' and o.status='cancelled')
        or (p_filter in ('paid','pending') and o.payment_status=p_filter))
      and (term='' or strpos(lower(o.id::text),term)>0
        or strpos(lower(o.customer_name),term)>0
        or (phone_digits<>'' and term ~ '^[0-9+(). /-]+$'
          and strpos(regexp_replace(o.customer_phone,'[^0-9]','','g'),phone_digits)>0))
    order by o.created_at desc,o.id desc limit 26
  ), page as (
    select to_jsonb(o) || jsonb_build_object(
      'store_locations', (select jsonb_build_object('name',s.name) from public.store_locations s where s.id=o.store_id),
      'order_items', coalesce((select jsonb_agg(to_jsonb(i) order by i.product_name) from public.order_items i where i.order_id=o.id),'[]'::jsonb)
    ) as details, o.created_at, o.id from matching o
    order by o.created_at desc,o.id desc limit 25
  )
  select jsonb_build_object('summary',public.admin_finance_summary(),
    'chart',coalesce((select jsonb_agg(to_jsonb(r)) from recent r),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(details order by created_at desc,id desc) from page),'[]'::jsonb),
    'has_more',(select count(*)>25 from matching)) into result;
  return result;
end;
$fn$;

revoke all on function public.admin_order_dashboard(text,text,timestamptz,uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_order_dashboard(text,text,timestamptz,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

