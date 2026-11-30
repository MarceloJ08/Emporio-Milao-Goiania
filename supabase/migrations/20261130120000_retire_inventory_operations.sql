begin;
set local lock_timeout = '5s';

-- Validate each line before aggregation. A negative duplicate cannot cancel a
-- positive quantity, even when the aggregate itself would be in range.
create function private.validate_order_line_quantities(items jsonb, maximum integer)
returns void language plpgsql immutable set search_path = ''
as $quantity$
declare
  item jsonb;
  amount text;
begin
  if jsonb_typeof(items) is distinct from 'array' then
    raise exception 'Itens do pedido inválidos.' using errcode='22023';
  end if;
  if jsonb_array_length(items) not between 1 and 60 then
    raise exception 'Número de itens inválido.' using errcode='22023';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    amount := item->>'quantity';
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'id') is distinct from 'string' or btrim(item->>'id') = ''
       or jsonb_typeof(item->'quantity') is distinct from 'number'
       or amount !~ '^[1-9][0-9]{0,2}$' then
      raise exception 'A quantidade deve ser um número inteiro positivo.' using errcode='22023';
    end if;
    if amount::integer > maximum then
      raise exception 'Quantidade acima do limite por produto.' using errcode='22023';
    end if;
  end loop;
end;
$quantity$;
revoke all on function private.validate_order_line_quantities(jsonb,integer)
  from public, anon, authenticated, service_role;

-- Work from the installed guarded PIN implementation. The migration stops if
-- its expected commercial, authorization or inventory boundaries are absent.
do $retire_inventory$
declare
  sale text := pg_get_functiondef('private.create_assisted_sale_discount_core(text,text,text,text,text,uuid,jsonb,numeric,numeric,text,text,text)'::regprocedure);
  online_order text := pg_get_functiondef('private.create_order(text,text,text,text,jsonb,text)'::regprocedure);
  quote_kit text := pg_get_functiondef('private.quote_gift_kit(jsonb)'::regprocedure);
  kit_order text := pg_get_functiondef('public.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb)'::regprocedure);
  unit_check text := $unit$if not exists(select 1 from public.store_locations where id=p_store_id and active)$unit$;
  item_check text := $items$if jsonb_typeof(p_items)<>$items$;
  sale_stock_pattern text := $sale_stock$(?s)insert into public\.store_inventory\(store_id,product_id,quantity\).*?Reserva automática da venda WhatsApp[^;]*;$sale_stock$;
  quote_stock_pattern text := $quote_stock$(?s)select coalesce\(jsonb_agg\(jsonb_build_object\('id',s\.id,'name',s\.name\) order by s\.name\),'\[\]'::jsonb\)\s+into stores from public\.store_locations.*?end if;\s+(?=if nullif\(p_kit->>'preset')$quote_stock$;
  kit_stock_pattern text := $kit_stock$(?s)for item in select \(k->>'store_id'\)::uuid store_id,.*?end loop;\s+(?=for kit in select value from jsonb_array_elements\(kits\))$kit_stock$;
  quote_unit_pattern text := $quote_unit$(?s),'store_id',selected_store,'stores',stores,\s+'store_name',\(select s\.name from public\.store_locations s where s\.id=selected_store\)$quote_unit$;
  kit_quote_check text := $price$
       or request->>'store_id' is distinct from kit->>'store_id'$price$;
begin
  sale := replace(sale,chr(13),'');
  online_order := replace(online_order,chr(13),'');
  quote_kit := replace(quote_kit,chr(13),'');
  kit_order := replace(kit_order,chr(13),'');

  if sale not like '%private.is_sales_staff()%' or sale not like '%private.check_assisted_discount_pin(%'
    or sale not like '%private.discount_pin_attempt_state%' or sale not like '%private.discount_pin_audit%'
    or sale not like '%effective_catalog_price(%' or sale not like '%v_discount>round(v_subtotal*0.03,2)%'
    or sale not like '%seller_name = p_assistant_name%'
    or strpos(sale,unit_check)=0 or strpos(sale,item_check)=0 or strpos(sale,'item.qty>500')=0
    or sale !~ sale_stock_pattern or strpos(sale,',discount_amount,stock_reserved)')=0
    or strpos(sale,',v_subtotal,v_discount,true)')=0 then
    raise exception 'O núcleo conciliado do PIN e seus limites de alteração não correspondem ao catálogo.';
  end if;

  if online_order not like '%private.can_use_account()%' or online_order not like '%effective_catalog_price(%'
    or online_order not like '%and p.active%' or online_order like '%inventory%'
    or strpos(online_order,item_check)=0 then
    raise exception 'A validação comercial do checkout não corresponde ao catálogo.';
  end if;

  if quote_kit !~ quote_stock_pattern or quote_kit !~ quote_unit_pattern
    or quote_kit not like '%p.active and p.elegivel_kit%' or quote_kit not like '%effective_catalog_price(%'
    or kit_order !~ kit_stock_pattern or strpos(kit_order,replace(kit_quote_check,chr(13),''))=0
    or kit_order not like '%private.can_use_account()%' or kit_order not like '%private.quote_gift_kit(request)%'
    or kit_order not like '%private.create_order(%' then
    raise exception 'As definições efetivas dos kits não correspondem ao catálogo.';
  end if;

  sale := replace(sale,unit_check,'if p_store_id is not null and not exists(select 1 from public.store_locations where id=p_store_id and active)');
  sale := replace(sale,item_check,'perform private.validate_order_line_quantities(p_items,99); '||item_check);
  sale := replace(sale,'item.qty>500','item.qty>99');
  sale := replace(sale,',discount_amount,stock_reserved)',',discount_amount)');
  sale := replace(sale,',v_subtotal,v_discount,true)',',v_subtotal,v_discount)');
  sale := replace(sale,' v_stock integer;','');
  sale := regexp_replace(sale,sale_stock_pattern,'');

  online_order := replace(online_order,item_check,'perform private.validate_order_line_quantities(p_items,99); '||item_check);
  quote_kit := regexp_replace(quote_kit,quote_stock_pattern,'');
  quote_kit := regexp_replace(quote_kit,quote_unit_pattern,'');
  quote_kit := regexp_replace(quote_kit,'[[:blank:]]+(stores jsonb|selected_store uuid);','', 'g');
  kit_order := regexp_replace(kit_order,kit_stock_pattern,'');
  kit_order := replace(kit_order,replace(kit_quote_check,chr(13),''),'');
  kit_order := replace(kit_order,'O preço ou a unidade do kit mudou.','O preço do kit mudou.');
  kit_order := replace(kit_order,'jsonb_build_array(kit - ''stores'')','jsonb_build_array(kit)');
  kit_order := replace(kit_order,'  item record;','');

  if sale ~ '(inventory|stock_reserved|v_stock)' or quote_kit ~ '(inventory|selected_store|store_locations)'
    or kit_order ~ '(inventory|store_id)' then
    raise exception 'Uma operação de estoque permaneceu em um caminho comercial.';
  end if;
  execute sale;
  execute online_order;
  execute quote_kit;
  execute kit_order;
end;
$retire_inventory$;

-- Keep historical rows, foreign keys and the old trigger definition.
alter table public.orders disable trigger orders_sync_inventory_after_status;

revoke all privileges on table public.inventory, public.inventory_movements,
  public.store_inventory, public.store_inventory_movements from public, anon, authenticated, service_role;

-- Old browser tabs and direct API callers lose execution, including any older
-- overload, without deleting historical tables or changing account policies.
do $close_inventory_api$
declare
  routine record;
  relation record;
  permission record;
begin
  for routine in
    select p.oid::regprocedure as signature
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname in ('register_stock_movement','register_store_stock_movement',
        'catalog_profile_availability','sync_order_inventory')
  loop
    execute format('revoke all privileges on function %s from PUBLIC, anon, authenticated, service_role',routine.signature);
  end loop;

  for permission in
    select c.oid::regclass as relation_name, a.attname
    from pg_attribute a join pg_class c on c.oid=a.attrelid
    where c.oid in ('public.inventory'::regclass,'public.inventory_movements'::regclass,
      'public.store_inventory'::regclass,'public.store_inventory_movements'::regclass)
      and a.attacl is not null and a.attnum>0 and not a.attisdropped
  loop
    execute format('revoke all privileges (%I) on table %s from PUBLIC, anon, authenticated, service_role',
      permission.attname,permission.relation_name);
  end loop;

  for relation in
    select p.pubname, c.oid::regclass as relation_name
    from pg_publication_rel r join pg_publication p on p.oid=r.prpubid
    join pg_class c on c.oid=r.prrelid
    where p.pubname='supabase_realtime' and c.oid in ('public.inventory'::regclass,
      'public.inventory_movements'::regclass,'public.store_inventory'::regclass,'public.store_inventory_movements'::regclass)
  loop
    execute format('alter publication %I drop table %s',relation.pubname,relation.relation_name);
  end loop;
  if exists (select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public'
    and tablename in ('inventory','inventory_movements','store_inventory','store_inventory_movements')) then
    raise exception 'A publicação Realtime ainda inclui o estoque por regra implícita.';
  end if;
end;
$close_inventory_api$;

notify pgrst, 'reload schema';
commit;
