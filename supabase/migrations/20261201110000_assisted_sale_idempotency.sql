begin;
set local lock_timeout = '5s';

create table private.assisted_sale_operations (
  seller_id uuid not null,
  operation_id uuid not null,
  commercial_hash bytea not null,
  order_id uuid,
  primary key (seller_id, operation_id)
);
alter table private.assisted_sale_operations enable row level security;
revoke all on table private.assisted_sale_operations from public, anon, authenticated, service_role;

create function private.run_idempotent_assisted_sale(
  p_operation_id uuid, p_assistant_name text, p_customer_name text, p_customer_phone text,
  p_delivery_address text, p_payment_method text, p_payment_status text, p_store_id uuid,
  p_items jsonb, p_order_discount numeric, p_discount_percent numeric, p_discount_pin text, p_notes text
)
returns jsonb language plpgsql security definer set search_path = ''
as $sale$
declare
  actor uuid := auth.uid();
  items jsonb := p_items;
  fingerprint bytea;
  saved private.assisted_sale_operations%rowtype;
  result jsonb;
begin
  if actor is null or private.is_sales_staff() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;
  perform private.require_discount_pin_request('create_assisted_sale_for_assistant');
  if p_operation_id is null then
    return private.discount_pin_error(400, 'SALE_OPERATION_REQUIRED', 'Identifique a operação da venda.');
  end if;
  if p_assistant_name is null or p_assistant_name not in ('Tawane', 'Gabriela', 'Victoria') then
    raise exception 'Selecione uma assistente válida.';
  end if;

  -- JSONB canonicaliza chaves; a ordenação neutraliza a ordem das linhas.
  -- Mantemos o conteúdo integral das linhas e não incluímos o PIN.
  if jsonb_typeof(items) = 'array' then
    select coalesce(jsonb_agg(value order by value),'[]'::jsonb) into items
    from jsonb_array_elements(items);
  end if;
  fingerprint := extensions.digest(convert_to(jsonb_build_array(
    p_operation_id, p_assistant_name, p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, items,
    trim_scale(p_order_discount), trim_scale(p_discount_percent), p_notes
  )::text, 'UTF8'), 'sha256');

  insert into private.assisted_sale_operations (seller_id, operation_id, commercial_hash)
  values (actor, p_operation_id, fingerprint)
  on conflict (seller_id, operation_id) do nothing;

  if not found then
    select * into strict saved from private.assisted_sale_operations
    where seller_id = actor and operation_id = p_operation_id;
    if saved.commercial_hash <> fingerprint then
      return private.discount_pin_error(409, 'SALE_OPERATION_CONFLICT', 'Esta operação já está vinculada a outros dados.');
    end if;
    if saved.order_id is null then
      raise exception 'Registro de operação sem pedido associado.';
    end if;
    return to_jsonb(saved.order_id);
  end if;

  result := private.create_assisted_sale_discount_core(p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount, p_discount_percent,
    p_discount_pin, p_notes, p_assistant_name);

  if jsonb_typeof(result) = 'object' then
    -- O PIN grava rejeições intencionalmente. Libera a chave sem apagar essa auditoria.
    delete from private.assisted_sale_operations where seller_id = actor and operation_id = p_operation_id;
    return result;
  end if;
  if jsonb_typeof(result) is distinct from 'string' then
    raise exception 'Resultado de registro de venda inesperado.';
  end if;
  update private.assisted_sale_operations
    set order_id = (result #>> '{}')::uuid
    where seller_id = actor and operation_id = p_operation_id;
  return result;
end;
$sale$;

-- As assinaturas públicas anteriores delegam a este ponto. Mantê-las com erro
-- explícito impede que telas em cache ou chamadas antigas gravem sem chave.
create or replace function private.run_discount_sale(
  p_for_assistant boolean, p_assistant_name text, p_customer_name text, p_customer_phone text,
  p_delivery_address text, p_payment_method text, p_payment_status text, p_store_id uuid,
  p_items jsonb, p_order_discount numeric, p_discount_percent numeric, p_discount_pin text, p_notes text
)
returns jsonb language plpgsql security definer set search_path = ''
as $legacy$
begin
  if auth.uid() is null or private.is_sales_staff() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;
  perform private.require_discount_pin_request(
    case when p_for_assistant then 'create_assisted_sale_for_assistant' else 'create_assisted_sale' end);
  return private.discount_pin_error(409, 'SALE_TERMINAL_OUTDATED', 'Atualize o terminal de vendas antes de registrar.');
end;
$legacy$;

create function public.create_assisted_sale_for_assistant(
  p_operation_id uuid, p_assistant_name text, p_customer_name text, p_customer_phone text,
  p_delivery_address text, p_payment_method text, p_payment_status text, p_store_id uuid,
  p_items jsonb, p_order_discount numeric default 0, p_discount_percent numeric default 0,
  p_discount_pin text default null, p_notes text default null
)
returns jsonb language sql security invoker set search_path = ''
as $rpc$
  select private.run_idempotent_assisted_sale(p_operation_id, p_assistant_name, p_customer_name, p_customer_phone,
    p_delivery_address, p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount,
    p_discount_percent, p_discount_pin, p_notes);
$rpc$;

revoke all on function
  private.run_idempotent_assisted_sale(uuid,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  public.create_assisted_sale_for_assistant(uuid,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.run_idempotent_assisted_sale(uuid,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  public.create_assisted_sale_for_assistant(uuid,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
