-- Keep the existing pricing and order writers behind a single guarded entry point.
begin;

alter function public.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb) set schema private;
revoke all on function private.create_order(text,text,text,text,jsonb,text)
  from public, anon, authenticated, service_role;
revoke all on function private.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb)
  from public, anon, authenticated, service_role;

create table private.checkout_operations (
  operation_id uuid primary key,
  buyer_id uuid not null,
  request_hash bytea,
  order_id uuid,
  check (request_hash is not null or order_id is null)
);
-- A reconciled key must remain closed even if the original order is later removed.
alter table private.checkout_operations enable row level security;
revoke all on private.checkout_operations from public, anon, authenticated, service_role;

create function public.create_checkout_order(
  p_operation_id uuid, p_customer_name text, p_customer_phone text,
  p_delivery_address text, p_payment_method text, p_items jsonb,
  p_notes text default null, p_kits jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := auth.uid();
  fingerprint bytea;
  operation private.checkout_operations%rowtype;
  registered_id uuid;
begin
  if buyer is null or private.can_use_account() is not true then
    raise exception 'Entre na sua conta para registrar o pedido.' using errcode = '42501';
  end if;
  if p_operation_id is null or jsonb_typeof(p_items) is distinct from 'array'
      or jsonb_typeof(p_kits) is distinct from 'array' then
    raise exception 'Operação ou sacola inválida.' using errcode = '22023';
  end if;

  select extensions.digest(convert_to(jsonb_build_array(
    p_operation_id, p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, coalesce(jsonb_agg(item order by item), '[]'::jsonb), p_notes, p_kits
  )::text, 'UTF8'), 'sha256')
  into fingerprint
  from jsonb_array_elements(p_items) as entry(item);

  insert into private.checkout_operations(operation_id, buyer_id, request_hash)
  values (p_operation_id, buyer, fingerprint)
  on conflict (operation_id) do nothing;

  if not found then
    select * into strict operation from private.checkout_operations where operation_id = p_operation_id;
    if operation.buyer_id = buyer and operation.request_hash = fingerprint and operation.order_id is not null then
      return operation.order_id;
    end if;
    raise exception 'Esta tentativa não pode ser reutilizada. Confira seus pedidos.' using errcode = 'PT409';
  end if;

  if p_kits = '[]'::jsonb then
    registered_id := private.create_order(
      p_customer_name, p_customer_phone, p_delivery_address, p_payment_method, p_items, p_notes);
  else
    registered_id := private.create_order_with_gift_kits(
      p_customer_name, p_customer_phone, p_delivery_address, p_payment_method, p_items, p_notes, p_kits);
  end if;

  if registered_id is null then
    raise exception 'O pedido não foi registrado.';
  end if;
  update private.checkout_operations set order_id = registered_id where operation_id = p_operation_id;
  return registered_id;
end;
$$;

create function public.resolve_checkout_order(p_operation_id uuid, p_close_if_missing boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := auth.uid();
  registered_id uuid;
begin
  if buyer is null or private.can_use_account() is not true then
    raise exception 'Entre na sua conta para consultar o pedido.' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'Operação inválida.' using errcode = '22023';
  end if;
  if p_close_if_missing is true then
    -- The same unique index serializes closing and registering. If closing wins,
    -- a delayed request can no longer create an order with this operation ID.
    insert into private.checkout_operations(operation_id, buyer_id)
    values (p_operation_id, buyer)
    on conflict (operation_id) do nothing;
  end if;
  select order_id into registered_id from private.checkout_operations
  where operation_id = p_operation_id and buyer_id = buyer;
  if not found and p_close_if_missing is true then
    raise exception 'Esta tentativa não pode ser reutilizada. Confira seus pedidos.' using errcode = 'PT409';
  end if;
  return registered_id;
end;
$$;

revoke all on function public.create_checkout_order(uuid,text,text,text,text,jsonb,text,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.resolve_checkout_order(uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.create_checkout_order(uuid,text,text,text,text,jsonb,text,jsonb) to authenticated;
grant execute on function public.resolve_checkout_order(uuid,boolean) to authenticated;

-- Cached checkouts must reload; leaving either old writer callable bypasses deduplication.
create or replace function public.create_order(
  p_customer_name text, p_customer_phone text, p_delivery_address text,
  p_payment_method text, p_items jsonb, p_notes text default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Atualize a página para registrar o pedido.' using errcode = 'PT409';
end;
$$;
create function public.create_order_with_gift_kits(
  p_customer_name text, p_customer_phone text, p_delivery_address text,
  p_payment_method text, p_items jsonb, p_notes text, p_kits jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Atualize a página para registrar o pedido.' using errcode = 'PT409';
end;
$$;
revoke all on function public.create_order(text,text,text,text,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_order(text,text,text,text,jsonb,text) to authenticated;
revoke all on function public.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
