begin;
set local lock_timeout = '5s';

create table private.discount_pin_lookup_secret (
  singleton boolean primary key check (singleton),
  secret bytea not null
);
alter table private.discount_pin_lookup_secret enable row level security;
revoke all on private.discount_pin_lookup_secret from public, anon, authenticated, service_role;
insert into private.discount_pin_lookup_secret values (true, extensions.gen_random_bytes(32));

create table private.discount_pins (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  pin_hash text not null check (pin_hash ~ '^\$2a\$12\$[./A-Za-z0-9]{53}$'),
  -- A keyed lookup limits each attempt to one new PIN plus the imported legacy PIN.
  lookup_key bytea unique,
  created_at timestamptz not null default clock_timestamp(),
  disabled_at timestamptz
);
create unique index discount_pins_one_legacy_idx on private.discount_pins ((true)) where lookup_key is null;
alter table private.discount_pins enable row level security;
revoke all on private.discount_pins from public, anon, authenticated, service_role;

insert into private.discount_pins(label, pin_hash, created_at)
select 'PIN anterior', pin_hash, coalesce(updated_at, clock_timestamp())
from private.sales_discount_config
where id = true and pin_version is not null and pin_hash ~ '^\$2a\$12\$[./A-Za-z0-9]{53}$';

create function private.discount_pin_lookup(value text)
returns bytea language sql stable set search_path = '' as $$
  select extensions.hmac(convert_to(value, 'UTF8'), secret, 'sha256')
  from private.discount_pin_lookup_secret where singleton
$$;
revoke all on function private.discount_pin_lookup(text) from public, anon, authenticated, service_role;

create function public.admin_list_discount_pins()
returns table(id uuid, label text, created_at timestamptz, disabled_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  return query select p.id,p.label,p.created_at,p.disabled_at from private.discount_pins p
    order by p.disabled_at is not null,p.created_at desc,p.id;
end
$$;

create function public.admin_create_discount_pin(p_label text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  code text := '';
  random_bytes bytea;
  digit integer;
begin
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  perform private.require_discount_pin_request('admin_create_discount_pin');
  if p_label is null or char_length(btrim(p_label)) not between 1 and 80 or p_label ~ '[[:cntrl:]]' then
    raise exception using errcode = '22023', message = 'Informe uma identificação de até 80 caracteres.';
  end if;
  while length(code) < 16 loop
    random_bytes := extensions.gen_random_bytes(24);
    for i in 0..23 loop
      digit := get_byte(random_bytes, i);
      if digit < 250 then code := code || (digit % 10)::text; end if;
      exit when length(code) = 16;
    end loop;
  end loop;

  -- Keep unique-constraint diagnostics clear of PINs, hashes and lookup values.
  insert into private.discount_pins(label,pin_hash,lookup_key)
  values (btrim(p_label),extensions.crypt(code,extensions.gen_salt('bf',12)),private.discount_pin_lookup(code))
  on conflict (lookup_key) do nothing;
  if not found then raise exception 'Não foi possível gerar este PIN. Tente novamente.'; end if;
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  return code;
end
$$;

create function public.admin_disable_discount_pin(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  perform private.require_discount_pin_request('admin_disable_discount_pin');
  update private.discount_pins set disabled_at=clock_timestamp() where id=p_id and disabled_at is null;
  return found;
end
$$;

-- A caller of the previous administrative contract cannot configure a second authority.
create or replace function private.admin_rotate_sales_discount_pin(p_new_pin text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if private.is_admin() is not true then
    raise exception using errcode = '42501', message = 'Acesso administrativo em AAL2 necessário.';
  end if;
  raise exception using errcode = 'PT409', message = 'Use o gerenciamento de PINs no painel administrativo.';
end
$$;

create function public.current_sales_staff()
returns text language sql stable security definer set search_path = '' as $$
  select s.full_name from auth.users u join private.sales_staff s on lower(s.email)=lower(u.email)
  where u.id=(select auth.uid()) and s.active and (select private.is_sales_staff())
$$;

revoke all on function public.admin_list_discount_pins(), public.admin_create_discount_pin(text),
  public.admin_disable_discount_pin(uuid), public.current_sales_staff() from public, anon, authenticated, service_role;
grant execute on function public.admin_list_discount_pins(), public.admin_create_discount_pin(text),
  public.admin_disable_discount_pin(uuid), public.current_sales_staff() to authenticated;



create or replace function private.check_assisted_discount_pin(p_discount_pin text, p_discount_percent numeric)
returns jsonb language plpgsql set search_path = ''
as $check$
declare
  actor uuid := auth.uid();
  saved_hash text;
  version uuid;
  attempts private.discount_pin_attempt_state%rowtype;
  now_at timestamptz;
begin
  if private.is_sales_staff() is not true then
    raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.';
  end if;
  if not exists (select from private.discount_pins where disabled_at is null) then
    return private.discount_pin_error(503, 'DISCOUNT_PIN_ROTATION_REQUIRED',
      'Nenhum PIN de desconto está ativo. Solicite autorização ao administrador.');
  end if;
  -- Changing the registry must not clear failed attempts or an existing lock.
  version := coalesce((select pin_version from private.sales_discount_config where id=true),
    '00000000-0000-0000-0000-000000000001'::uuid);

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

  if p_discount_pin ~ '^[0-9]{8,16}$' then
    select pin_hash into saved_hash from private.discount_pins
      where lookup_key=private.discount_pin_lookup(p_discount_pin) and disabled_at is null for share;
    if saved_hash is not null and extensions.crypt(p_discount_pin,saved_hash)=saved_hash then
      return null;
    end if;
    select pin_hash into saved_hash from private.discount_pins
      where lookup_key is null and disabled_at is null for share;
    if saved_hash is not null and extensions.crypt(p_discount_pin,saved_hash)=saved_hash then
      return null;
    end if;
  end if;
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
end;
$check$;

-- Keep the previously deployed sale writers and their commercial arithmetic.
do $replace$
declare
  core text := replace(pg_get_functiondef('private.create_assisted_sale_discount_core(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text,text)'::regprocedure),chr(13),'');
  writer text := replace(pg_get_functiondef('private.run_idempotent_assisted_sale(uuid,text,text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text)'::regprocedure),chr(13),'');
  override_name text := $old$ if p_assistant_name is not null then
  update public.orders set seller_name = p_assistant_name
  where id = v_order and seller_user_id = auth.uid() and sales_channel = 'whatsapp';
  if not found then raise exception 'Não foi possível registrar a identificação da assistente.'; end if;
 end if;
$old$;
  reset_version text := $old$, locked_until=null,
    pin_version=(select pin_version from private.sales_discount_config where id=true)$old$;
  hardcoded_names text := $old$  if p_assistant_name is null or p_assistant_name not in ('Tawane', 'Gabriela', 'Victoria') then
    raise exception 'Selecione uma assistente válida.';
  end if;
$old$;
begin
  if strpos(core,override_name)=0 or strpos(core,reset_version)=0 or strpos(writer,hardcoded_names)=0 then
    raise exception 'A versão instalada das funções de venda diverge da versão esperada.';
  end if;
  execute replace(replace(core,override_name,''),reset_version,', locked_until=null');
  execute replace(writer,hardcoded_names,'');
end
$replace$;

notify pgrst, 'reload schema';
commit;

