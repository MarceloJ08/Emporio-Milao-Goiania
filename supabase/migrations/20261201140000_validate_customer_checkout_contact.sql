begin;
set local lock_timeout = '5s';

create function private.normalize_checkout_whatsapp(value text)
returns text language plpgsql immutable strict set search_path = '' as $fn$
declare
  clean text := btrim(value);
  digits text;
begin
  if clean !~ '^\+?[0-9[:space:]().-]+$' then return null; end if;
  digits := regexp_replace(clean, '[^0-9]', '', 'g');
  if left(clean, 1) = '+' and digits !~ '^55[0-9]{10,11}$' then return null; end if;
  if digits ~ '^55[0-9]{10,11}$' then digits := substr(digits, 3); end if;
  if digits !~ '^[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'
     or substr(digits, 3) ~ '^([0-9])\1+$' then return null; end if;
  return digits;
end;
$fn$;

create function private.validate_profile_checkout_whatsapp()
returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'UPDATE' and new.phone is not distinct from old.phone then return new; end if;
  if coalesce(btrim(new.phone), '') = '' then return new; end if;
  new.phone := private.normalize_checkout_whatsapp(new.phone);
  if new.phone is null then
    raise exception using errcode = '22023', message = 'Informe um WhatsApp brasileiro válido com DDD.';
  end if;
  return new;
end;
$fn$;

create function private.validate_online_checkout_contact()
returns trigger language plpgsql set search_path = '' as $fn$
declare
  address text := btrim(coalesce(new.delivery_address, ''));
begin
  new.customer_phone := private.normalize_checkout_whatsapp(new.customer_phone);
  if new.customer_phone is null then
    raise exception using errcode = '22023', message = 'Informe um WhatsApp brasileiro válido com DDD.';
  end if;
  if address <> 'Retirada a combinar pelo WhatsApp' and (
    length(address) < 8 or length(regexp_replace(address, '[^[:alpha:]]', '', 'g')) < 3
    or address !~ '([0-9]|[[:alpha:]]+[[:space:]]+[[:alpha:]]+)'
    or address ~* '^(teste|asdf|qwer|xyz|abc|rua|endereço)[[:space:]0-9.,/-]*$'
    or address ~* '([[:alpha:]])\1{5}'
  ) then
    raise exception using errcode = '22023', message = 'Informe o endereço completo para entrega.';
  end if;
  return new;
end;
$fn$;

-- Keep helper execution limited to the owning trigger functions.
alter function private.validate_profile_checkout_whatsapp() security definer;
alter function private.validate_online_checkout_contact() security definer;
revoke all on function private.normalize_checkout_whatsapp(text),
  private.validate_profile_checkout_whatsapp(), private.validate_online_checkout_contact()
  from public, anon, authenticated, service_role;

-- Auth seeds a new profile. After creation, only the verified email is owned by Auth.
-- A legacy Auth phone is optional and must not prevent profile or email updates.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  insert into public.profiles as profile (id, full_name, phone, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    private.normalize_checkout_whatsapp(new.phone),
    nullif(lower(new.email), '')
  )
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now()
    where profile.email is distinct from excluded.email;
  return new;
end;
$fn$;

create trigger profiles_validate_checkout_whatsapp
before insert or update of phone on public.profiles
for each row execute function private.validate_profile_checkout_whatsapp();

create trigger orders_validate_online_checkout_contact
before insert on public.orders
for each row when (new.sales_channel = 'online')
execute function private.validate_online_checkout_contact();

commit;

