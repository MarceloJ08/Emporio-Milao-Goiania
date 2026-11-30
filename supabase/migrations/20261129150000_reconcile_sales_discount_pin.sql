begin;

-- Match the six reviewed routines after Phase 2 before changing any entry point.
do $preflight$
declare
  routine record;
  current_body text;
begin
  if not exists (
       select 1 from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
     ) or not has_schema_privilege('authenticated', 'private', 'USAGE')
     or to_regprocedure('extensions.crypt(text,text)') is null
     or to_regprocedure('extensions.gen_salt(text,integer)') is null
     or not exists (
       select 1 from pg_class where oid = 'private.sales_discount_config'::regclass
         and relrowsecurity and relforcerowsecurity
     ) then
    raise exception 'Pré-requisitos de segurança do PIN divergentes.';
  end if;

  for routine in
    select * from (values
      ('private.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text)', 'bd32bda51859b3467a2694b5edb2c931', true),
      ('private.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)', '33386cdd652e8a073ced662dedbe3f51', true),
      ('private.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)', '97246726dde3e4e998ecb95af59dbf03', true),
      ('public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text)', 'd6cd2f26b44ce6b41fef3388dc15534a', false),
      ('public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)', '2e8cda4e64120e45e0592272f421200f', false),
      ('public.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)', 'dfa8b8e8b5bee22fbc8859a52c7df4df', false)
    ) as reviewed(signature, checksum, definer)
  loop
    select md5(regexp_replace(prosrc, '[[:space:]]', '', 'g')) into current_body
      from pg_proc where oid = to_regprocedure(routine.signature)
        and prorettype = 'uuid'::regtype and prosecdef = routine.definer
        and proconfig = array['search_path=""']
        and pg_get_userbyid(proowner) = current_user
        and pg_get_expr(proargdefaults, 0) = case pronargs
          when 9 then '0, NULL::text'
          else '0, 0, NULL::text, NULL::text'
        end
        and proargnames = case pronargs
          when 9 then array['p_customer_name','p_customer_phone','p_delivery_address','p_payment_method',
            'p_payment_status','p_store_id','p_items','p_order_discount','p_notes']
          when 11 then array['p_customer_name','p_customer_phone','p_delivery_address','p_payment_method',
            'p_payment_status','p_store_id','p_items','p_order_discount','p_discount_percent','p_discount_pin','p_notes']
          when 12 then array['p_assistant_name','p_customer_name','p_customer_phone','p_delivery_address',
            'p_payment_method','p_payment_status','p_store_id','p_items','p_order_discount','p_discount_percent',
            'p_discount_pin','p_notes']
        end;
    if current_body is distinct from routine.checksum then
      raise exception 'Definição divergente, revise antes da publicação: %.', routine.signature;
    end if;
  end loop;

  if not exists (
    select 1 from pg_proc where oid = to_regprocedure('private.is_admin()')
      and regexp_replace(lower(prosrc), '[[:space:]]', '', 'g')
        = 'selectprivate.has_admin_role()andprivate.has_live_staff_aal2();'
  ) or not exists (
    select 1 from pg_proc where oid = to_regprocedure('private.is_sales_staff()')
      and regexp_replace(lower(prosrc), '[[:space:]]', '', 'g')
        = 'selectprivate.has_sales_role()andprivate.has_live_staff_aal2();'
  ) then raise exception 'Guardas de MFA divergentes.'; end if;
end;
$preflight$;

-- Existing hashes remain private and are not accepted until a fresh PIN is set.
alter table private.sales_discount_config add column pin_version uuid;

create table private.discount_pin_attempt_state (
  staff_user_id uuid primary key,
  pin_version uuid not null,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  window_started_at timestamptz not null,
  locked_until timestamptz
);

create table private.discount_pin_audit (
  id bigint generated always as identity primary key,
  staff_user_id uuid not null,
  event_type text not null check (event_type in ('invalid', 'authorized', 'sale_rejected', 'rotated')),
  created_at timestamptz not null default clock_timestamp(),
  requested_percent numeric,
  applied_percent numeric,
  order_id uuid references public.orders(id) on delete set null
);
create index discount_pin_audit_actor_time_idx on private.discount_pin_audit (staff_user_id, created_at desc);
create index discount_pin_audit_order_idx on private.discount_pin_audit (order_id) where order_id is not null;
alter table private.discount_pin_attempt_state enable row level security;
alter table private.discount_pin_attempt_state force row level security;
alter table private.discount_pin_audit enable row level security;
alter table private.discount_pin_audit force row level security;
revoke all on table private.discount_pin_attempt_state, private.discount_pin_audit
  from public, anon, authenticated, service_role;
revoke all on sequence private.discount_pin_audit_id_seq from public, anon, authenticated, service_role;

create function private.require_discount_pin_request(p_route text)
returns void language plpgsql set search_path = ''
as $request$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
begin
  if current_setting('request.method', true) is distinct from 'POST'
     or not coalesce(current_setting('request.path', true) in
       ('/rpc/' || p_route, '/rest/v1/rpc/' || p_route), false)
     or lower(coalesce(headers->>'prefer', '')) ~ '(^|[,[:space:]])tx[[:space:]]*='
     or lower(btrim(coalesce(headers->>'accept', '*/*'))) not in ('application/json', '*/*') then
    raise exception using errcode = '42501', message = 'Use o endpoint autorizado de desconto.';
  end if;
end;
$request$;

-- Return a normal SQL result with an HTTP error so PostgREST commits the audit.
create function private.discount_pin_error(p_status integer, p_code text, p_message text)
returns jsonb language plpgsql set search_path = ''
as $error$
begin
  perform set_config('response.status', p_status::text, true);
  return jsonb_build_object('code', p_code, 'message', p_message, 'details', null, 'hint', null);
end;
$error$;

create function private.check_assisted_discount_pin(p_discount_pin text, p_discount_percent numeric)
returns jsonb language plpgsql set search_path = ''
as $check$
declare
  actor uuid := auth.uid();
  saved_hash text;
  version uuid;
  attempts private.discount_pin_attempt_state%rowtype;
  now_at timestamptz;
begin
  select pin_hash, pin_version into saved_hash, version
    from private.sales_discount_config where id = true for share;
  if version is null or saved_hash is null or saved_hash !~ '^\$2a\$12\$[./A-Za-z0-9]{53}$' then
    return private.discount_pin_error(503, 'DISCOUNT_PIN_ROTATION_REQUIRED',
      'O PIN de descontos especiais precisa ser configurado por um administrador.');
  end if;

  insert into private.discount_pin_attempt_state (staff_user_id, pin_version, window_started_at)
    values (actor, version, clock_timestamp()) on conflict (staff_user_id) do nothing;
  select * into strict attempts from private.discount_pin_attempt_state
    where staff_user_id = actor for update;
  now_at := clock_timestamp();
  if private.is_sales_staff() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;
  if attempts.pin_version = version and attempts.locked_until > now_at then
    return private.discount_pin_error(429, 'DISCOUNT_PIN_LOCKED',
      'Limite de tentativas do PIN atingido. Tente novamente mais tarde.');
  end if;
  if attempts.pin_version <> version or attempts.locked_until is not null
     or attempts.window_started_at <= now_at - interval '15 minutes' then
    attempts.failed_attempts := 0;
    attempts.window_started_at := now_at;
    attempts.locked_until := null;
  end if;

  -- Keep oversized, malformed and absent input out of the bcrypt call.
  if (case when p_discount_pin ~ '^[0-9]{8,16}$'
         then extensions.crypt(p_discount_pin, saved_hash) = saved_hash
         else false end) is not true then
    attempts.failed_attempts := attempts.failed_attempts + 1;
    if attempts.failed_attempts = 5 then
      attempts.locked_until := now_at + interval '15 minutes';
    end if;
    update private.discount_pin_attempt_state
      set pin_version = version, failed_attempts = attempts.failed_attempts,
          window_started_at = attempts.window_started_at, locked_until = attempts.locked_until
      where staff_user_id = actor;
    insert into private.discount_pin_audit (staff_user_id, event_type, requested_percent)
      values (actor, 'invalid', p_discount_percent);
    if attempts.locked_until is not null then
      return private.discount_pin_error(429, 'DISCOUNT_PIN_LOCKED',
        'Limite de tentativas do PIN atingido. Tente novamente mais tarde.');
    end if;
    return private.discount_pin_error(400, 'DISCOUNT_PIN_INVALID', 'PIN de autorização inválido.');
  end if;
  return null;
end;
$check$;

-- Clone the exact production core, leaving its commercial arithmetic and stock
-- statements in place. The only branches changed are PIN validation and auditing.
do $wire$
declare
  source text := pg_get_functiondef('private.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)'::regprocedure);
  old_pin text := $old$ if v_discount>round(v_subtotal*0.03,2) then
  if length(coalesce(p_discount_pin,'')) not between 1 and 72 then
   raise exception 'Informe a senha de autorização para desconto acima de 3%%.';
  end if;
  select pin_hash into v_pin_hash from private.sales_discount_config where id=true;
  v_pin_valid:=v_pin_hash is not null and extensions.crypt(p_discount_pin,v_pin_hash)=v_pin_hash;
  if not v_pin_valid then raise exception 'Senha de autorização inválida para desconto acima de 3%%.'; end if;
 end if;$old$;
  new_pin text := $new$ v_special:=v_discount>round(v_subtotal*0.03,2);
 if v_special then
  v_pin_error:=private.check_assisted_discount_pin(p_discount_pin,p_discount_percent);
  if v_pin_error is not null then return v_pin_error; end if;
 end if;
 begin$new$;
  sale_result text := $result$ if p_assistant_name is not null then
  update public.orders set seller_name = p_assistant_name
  where id = v_order and seller_user_id = auth.uid() and sales_channel = 'whatsapp';
  if not found then raise exception 'Não foi possível registrar a identificação da assistente.'; end if;
 end if;
 exception when raise_exception or data_exception or integrity_constraint_violation then
  if not v_special then raise; end if;
  insert into private.discount_pin_audit (staff_user_id,event_type,requested_percent)
    values (v_seller,'sale_rejected',p_discount_percent);
  return private.discount_pin_error(400,'DISCOUNT_SALE_REJECTED',
    'A venda não foi concluída. Confira os dados do pedido, os descontos e o estoque.');
 end;
 if v_special then
  update private.discount_pin_attempt_state set failed_attempts=0,
    window_started_at=clock_timestamp(), locked_until=null,
    pin_version=(select pin_version from private.sales_discount_config where id=true)
    where staff_user_id=v_seller;
  insert into private.discount_pin_audit (staff_user_id,event_type,requested_percent,applied_percent,order_id)
    values (v_seller,'authorized',p_discount_percent,round(v_discount/v_subtotal*100,4),v_order);
 end if;
 return to_jsonb(v_order);$result$;
begin
  -- SQL Editor clients may transmit CRLF inside dollar-quoted literals.
  source := replace(source, chr(13), '');
  old_pin := replace(old_pin, chr(13), '');
  new_pin := replace(new_pin, chr(13), '');
  sale_result := replace(sale_result, chr(13), '');
  if strpos(source,old_pin)=0 then
    raise exception 'Transformação comercial interrompida: bloco original do PIN não localizado.';
  elsif strpos(source,' v_pin_hash text; v_pin_valid boolean:=false;')=0 then
    raise exception 'Transformação comercial interrompida: declaração do PIN não localizada.';
  elsif strpos(source,' return v_order;')=0 then
    raise exception 'Transformação comercial interrompida: retorno original não localizado.';
  elsif strpos(source,'p_notes text DEFAULT NULL::text)')=0
     or strpos(source,' RETURNS uuid')=0
     or strpos(source,'FUNCTION private.create_assisted_sale(')=0 then
    raise exception 'Transformação comercial interrompida: assinatura original divergente.';
  end if;
  source := replace(source,'FUNCTION private.create_assisted_sale(','FUNCTION private.create_assisted_sale_discount_core(');
  source := replace(source,'p_notes text DEFAULT NULL::text)','p_notes text DEFAULT NULL::text, p_assistant_name text DEFAULT NULL::text)');
  source := replace(source,' RETURNS uuid',' RETURNS jsonb');
  source := replace(source,' v_pin_hash text; v_pin_valid boolean:=false;',' v_pin_error jsonb; v_special boolean;');
  source := replace(source,old_pin,new_pin);
  source := replace(source,' return v_order;',sale_result);
  if strpos(source,'extensions.crypt(')<>0 then raise exception 'Verificação antiga ainda presente.'; end if;
  execute source;
end;
$wire$;

create function private.run_discount_sale(
  p_for_assistant boolean, p_assistant_name text, p_customer_name text, p_customer_phone text,
  p_delivery_address text, p_payment_method text, p_payment_status text, p_store_id uuid,
  p_items jsonb, p_order_discount numeric, p_discount_percent numeric, p_discount_pin text, p_notes text
)
returns jsonb language plpgsql security definer set search_path = ''
as $sale$
begin
  if auth.uid() is null or private.is_sales_staff() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;
  perform private.require_discount_pin_request(
    case when p_for_assistant then 'create_assisted_sale_for_assistant' else 'create_assisted_sale' end);
  if p_for_assistant and (p_assistant_name is null or p_assistant_name not in ('Tawane', 'Gabriela', 'Victoria')) then
    raise exception 'Selecione uma assistente válida.';
  end if;
  return private.create_assisted_sale_discount_core(p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount, p_discount_percent,
    p_discount_pin, p_notes, case when p_for_assistant then p_assistant_name end);
end;
$sale$;

create function private.admin_rotate_sales_discount_pin(p_new_pin text)
returns boolean language plpgsql security definer set search_path = ''
as $rotate$
declare
  actor uuid := auth.uid();
begin
  if actor is null or private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  perform private.require_discount_pin_request('admin_rotate_sales_discount_pin');
  if p_new_pin is null or p_new_pin !~ '^[0-9]{8,16}$' then
    raise exception using errcode = '22023', message = 'O novo PIN deve ter de 8 a 16 dígitos.';
  end if;
  insert into private.sales_discount_config (id, pin_hash, updated_at, pin_version)
    values (true, extensions.crypt(p_new_pin, extensions.gen_salt('bf',12)), clock_timestamp(), gen_random_uuid())
  on conflict (id) do update set pin_hash = excluded.pin_hash, updated_at = excluded.updated_at,
    pin_version = excluded.pin_version;
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  insert into private.discount_pin_audit (staff_user_id, event_type) values (actor, 'rotated');
  return true;
end;
$rotate$;

drop function public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text);
drop function public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text);
drop function public.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text);
drop function private.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text);
drop function private.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text);
drop function private.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text);

create function public.create_assisted_sale(
  p_customer_name text, p_customer_phone text, p_delivery_address text, p_payment_method text,
  p_payment_status text, p_store_id uuid, p_items jsonb, p_order_discount numeric default 0, p_notes text default null
)
returns jsonb language sql security invoker set search_path = ''
as $rpc$
  select private.run_discount_sale(false, null, p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount, 0, null, p_notes);
$rpc$;

create function public.create_assisted_sale(
  p_customer_name text, p_customer_phone text, p_delivery_address text, p_payment_method text,
  p_payment_status text, p_store_id uuid, p_items jsonb, p_order_discount numeric default 0,
  p_discount_percent numeric default 0, p_discount_pin text default null, p_notes text default null
)
returns jsonb language sql security invoker set search_path = ''
as $rpc$
  select private.run_discount_sale(false, null, p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount, p_discount_percent, p_discount_pin, p_notes);
$rpc$;

create function public.create_assisted_sale_for_assistant(
  p_assistant_name text, p_customer_name text, p_customer_phone text, p_delivery_address text,
  p_payment_method text, p_payment_status text, p_store_id uuid, p_items jsonb,
  p_order_discount numeric default 0, p_discount_percent numeric default 0, p_discount_pin text default null,
  p_notes text default null
)
returns jsonb language sql security invoker set search_path = ''
as $rpc$
  select private.run_discount_sale(true, p_assistant_name, p_customer_name, p_customer_phone, p_delivery_address,
    p_payment_method, p_payment_status, p_store_id, p_items, p_order_discount, p_discount_percent, p_discount_pin, p_notes);
$rpc$;

create function public.admin_rotate_sales_discount_pin(p_new_pin text)
returns boolean language sql security invoker set search_path = ''
as $rpc$ select private.admin_rotate_sales_discount_pin(p_new_pin); $rpc$;

revoke all on function private.require_discount_pin_request(text), private.discount_pin_error(integer,text,text),
  private.check_assisted_discount_pin(text,numeric),
  private.create_assisted_sale_discount_core(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text,text)
  from public, anon, authenticated, service_role;
revoke execute on function
  private.run_discount_sale(boolean,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  private.admin_rotate_sales_discount_pin(text), public.admin_rotate_sales_discount_pin(text),
  public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text),
  public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  public.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.run_discount_sale(boolean,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  private.admin_rotate_sales_discount_pin(text), public.admin_rotate_sales_discount_pin(text),
  public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,text),
  public.create_assisted_sale(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text),
  public.create_assisted_sale_for_assistant(text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
