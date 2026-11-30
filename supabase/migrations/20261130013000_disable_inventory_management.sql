-- Pause inventory administration and automatic movements, preserving the ledger.
alter table public.orders disable trigger orders_sync_inventory_after_status;

revoke execute on function public.register_stock_movement(text,text,integer,text)
  from public, anon, authenticated;
revoke execute on function public.register_store_stock_movement(uuid,text,text,integer,text)
  from public, anon, authenticated;
revoke execute on function private.register_stock_movement(text,text,integer,text)
  from public, anon, authenticated;
revoke execute on function private.register_store_stock_movement(uuid,text,text,integer,text)
  from public, anon, authenticated;
revoke insert, update, delete, truncate on public.inventory, public.inventory_movements,
  public.store_inventory, public.store_inventory_movements from public, anon, authenticated;

create or replace function public.catalog_profile_availability()
returns jsonb language sql stable security definer set search_path to ''
as $function$
  select jsonb_build_object(
    'inventory_disabled', true,
    'stores', coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb)
  )
  from public.store_locations s where s.active and s.name <> 'Galpão';
$function$;

CREATE OR REPLACE FUNCTION private.create_assisted_sale_discount_core(p_customer_name text, p_customer_phone text, p_delivery_address text, p_payment_method text, p_payment_status text, p_store_id uuid, p_items jsonb, p_order_discount numeric DEFAULT 0, p_discount_percent numeric DEFAULT 0, p_discount_pin text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_assistant_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$begin if private.is_sales_staff() is not true then raise exception using errcode = '42501', message = 'Acesso não autorizado para esta sessão.'; end if;

declare
 v_seller uuid:=auth.uid(); v_email text; v_seller_name text; v_order uuid;
 v_subtotal numeric(12,2):=0; v_line_discount numeric(12,2):=0; v_discount numeric(12,2):=0;
 v_percent_discount numeric(12,2):=0; v_total numeric(12,2):=0; v_discount_base numeric(12,2):=0;
 v_count integer; item record; v_list numeric(12,2); v_sale numeric(12,2);
 v_pin_error jsonb; v_special boolean;
begin
 if v_seller is null or not private.is_sales_staff() then raise exception 'Acesso de vendedor autorizado necessário.'; end if;
 select lower(u.email),s.full_name into v_email,v_seller_name
 from auth.users u join private.sales_staff s on lower(s.email)=lower(u.email) where u.id=v_seller and s.active;
 if length(trim(coalesce(p_customer_name,'')))<2 then raise exception 'Informe o nome do cliente.'; end if;
 if length(regexp_replace(coalesce(p_customer_phone,''),'[^0-9]','','g'))<10 then raise exception 'Informe um WhatsApp válido.'; end if;
 if length(trim(coalesce(p_delivery_address,'')))<8 then raise exception 'Informe o endereço de entrega ou retirada.'; end if;
 if p_payment_method not in ('pix','dinheiro','cartao_entrega') then raise exception 'Forma de pagamento inválida.'; end if;
 if p_payment_status not in ('pending','paid') then raise exception 'Status de pagamento inválido.'; end if;
 if not exists(select 1 from public.store_locations where id=p_store_id and active) then raise exception 'Selecione uma unidade válida.'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'Adicione pelo menos um produto.'; end if;
 select count(*) into v_count from jsonb_array_elements(p_items);
 if v_count>60 then raise exception 'Limite de 60 produtos diferentes por venda.'; end if;
 if coalesce(p_order_discount,0)<0 or coalesce(p_discount_percent,0)<0 or coalesce(p_discount_percent,0)>100 then raise exception 'Desconto inválido.'; end if;
 for item in
  select (x->>'id')::text product_id,sum((x->>'quantity')::integer)::integer qty,min(nullif(x->>'unit_price','')::numeric) sale_price
  from jsonb_array_elements(p_items) x group by (x->>'id') order by (x->>'id')
 loop
  if item.qty<1 or item.qty>500 then raise exception 'Quantidade inválida.'; end if;
  select private.effective_catalog_price(p.price, p.promotion_day, p.promotion_price) into v_list from public.products p where p.id=item.product_id and p.active for share;
  if not found then raise exception 'Produto indisponível: %.',item.product_id; end if;
  v_sale:=coalesce(item.sale_price,v_list);
  if v_sale<=0 or v_sale>v_list then raise exception 'Preço unitário inválido para %.',item.product_id; end if;
  v_subtotal:=v_subtotal+(v_list*item.qty);
  v_line_discount:=v_line_discount+((v_list-v_sale)*item.qty);
 end loop;
 v_discount_base:=greatest(0,v_subtotal-v_line_discount-coalesce(p_order_discount,0));
 v_percent_discount:=round(v_discount_base*coalesce(p_discount_percent,0)/100,2);
 v_discount:=v_line_discount+coalesce(p_order_discount,0)+v_percent_discount;
 if v_discount>v_subtotal then raise exception 'Desconto não pode superar o subtotal.'; end if;
 if v_subtotal=0 then raise exception 'O subtotal da venda deve ser positivo.'; end if;
 v_special:=v_discount>round(v_subtotal*0.03,2);
 if v_special then
  v_pin_error:=private.check_assisted_discount_pin(p_discount_pin,p_discount_percent);
  if v_pin_error is not null then return v_pin_error; end if;
 end if;
 begin
 v_total:=v_subtotal-v_discount;
 insert into public.orders(user_id,customer_name,customer_phone,delivery_address,payment_method,notes,status,total_amount,payment_status,paid_at,sales_channel,seller_user_id,seller_name,seller_email,store_id,subtotal_amount,discount_amount)
 values(null,trim(p_customer_name),regexp_replace(p_customer_phone,'[^0-9]','','g'),trim(p_delivery_address),p_payment_method,nullif(trim(coalesce(p_notes,'')),''),'confirmed',v_total,p_payment_status,case when p_payment_status='paid' then now() else null end,'whatsapp',v_seller,v_seller_name,v_email,p_store_id,v_subtotal,v_discount)
 returning id into v_order;
 for item in
  select (x->>'id')::text product_id,sum((x->>'quantity')::integer)::integer qty,min(nullif(x->>'unit_price','')::numeric) sale_price
  from jsonb_array_elements(p_items) x group by (x->>'id') order by (x->>'id')
 loop
  select private.effective_catalog_price(p.price, p.promotion_day, p.promotion_price) into v_list from public.products p where p.id=item.product_id and p.active;
  v_sale:=coalesce(item.sale_price,v_list);
  insert into public.order_items(order_id,product_id,product_name,quantity,unit_price,list_unit_price,discount_amount)
  select v_order,p.id,p.name,item.qty,v_sale,v_list,(v_list-v_sale)*item.qty from public.products p where p.id=item.product_id;
 end loop;
 if p_assistant_name is not null then
  update public.orders set seller_name = p_assistant_name
  where id = v_order and seller_user_id = auth.uid() and sales_channel = 'whatsapp';
  if not found then raise exception 'Não foi possível registrar a identificação da assistente.'; end if;
 end if;
 exception when raise_exception or data_exception or integrity_constraint_violation then
  if not v_special then raise; end if;
  insert into private.discount_pin_audit (staff_user_id,event_type,requested_percent)
    values (v_seller,'sale_rejected',p_discount_percent);
  return private.discount_pin_error(400,'DISCOUNT_SALE_REJECTED',
    'A venda não foi concluída. Confira os dados do pedido, os descontos.');
 end;
 if v_special then
  update private.discount_pin_attempt_state set failed_attempts=0,
    window_started_at=clock_timestamp(), locked_until=null,
    pin_version=(select pin_version from private.sales_discount_config where id=true)
    where staff_user_id=v_seller;
  insert into private.discount_pin_audit (staff_user_id,event_type,requested_percent,applied_percent,order_id)
    values (v_seller,'authorized',p_discount_percent,round(v_discount/v_subtotal*100,4),v_order);
 end if;
 return to_jsonb(v_order);
end
;
end;$function$;

CREATE OR REPLACE FUNCTION private.quote_gift_kit(p_kit jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ids text[];
  components jsonb;
  stores jsonb;
  listed_total numeric(12,2);
  price numeric(12,2);
  selected_store uuid;
  preset public.gift_kit_presets%rowtype;
  occasion text := p_kit->>'occasion';
  method text := p_kit->>'method';
  card_style text := p_kit->>'style';
  card_message text := coalesce(p_kit->>'message','');
  giver text := trim(coalesce(p_kit->>'from',''));
  recipient text := trim(coalesce(p_kit->>'to',''));
  delivery_address text := trim(coalesce(p_kit->>'address',''));
  delivery_day date;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if jsonb_typeof(p_kit->'ids') is distinct from 'array' then raise exception 'Selecione os itens do kit.'; end if;
  if jsonb_array_length(p_kit->'ids') not between 2 and 6 then raise exception 'Seleção do kit inválida.'; end if;
  select array_agg(id order by id) into ids from jsonb_array_elements_text(p_kit->'ids') as item(id);
  if cardinality(ids) <> (select count(distinct id) from unnest(ids) as item(id)) then
    raise exception 'Escolha produtos diferentes no kit.';
  end if;
  if occasion is null or occasion not in ('natal','namorados','aniversario','agradecimento','corporativo','outra')
     or method is null or method not in ('delivery','pickup')
     or card_style is null or card_style not in ('classico','romantico','corporativo')
     or length(card_message)>200 or length(giver)>80 or length(recipient)>80
     or concat_ws(' ',card_message,giver,recipient) ~* '\m(puta|puto|merda|caralho|porra|vadia)\M'
  then raise exception 'Revise a ocasião, a entrega e o texto do cartão.'; end if;
  if method='delivery' then
    delivery_day := nullif(p_kit->>'date','')::date;
    if length(delivery_address) not between 8 and 300 or delivery_day is null or delivery_day<today
    then raise exception 'Informe o endereço e uma data de entrega válida.'; end if;
    if occasion='natal' and exists (
      select 1 from public.gift_kit_settings k where k.id and k.deadline_date is not null
        and today>k.deadline_date and delivery_day<make_date(extract(year from k.deadline_date)::int+1,1,1))
    then raise exception 'O prazo definido para os pedidos de Natal já passou.'; end if;
  end if;

  select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'category',p.categoria_kit,'price',q.price) order by p.categoria_kit,p.name),
         sum(q.price)::numeric(12,2)
  into components,listed_total
  from public.products p
  cross join lateral (select private.effective_catalog_price(p.price,p.promotion_day,p.promotion_price) price) q
  where p.id=any(ids) and p.active and p.elegivel_kit and q.price>0
  having count(*)=cardinality(ids)
    and count(*) filter (where p.categoria_kit='vinho' and p.tipo_vinho is not null)=1
    and count(*) filter (where p.categoria_kit='embalagem')=1
    and count(*) filter (where p.categoria_kit in ('queijo','petisco'))<=2
    and count(*) filter (where p.categoria_kit in ('acessorio','doce'))<=1;
  if components is null then raise exception 'Revise os itens, o vinho e a embalagem do kit.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.name),'[]'::jsonb)
  into stores from public.store_locations s where s.active and s.name <> 'Galpão';
  if jsonb_array_length(stores)=0 then raise exception 'Nenhuma unidade disponível para o kit.'; end if;
  selected_store := nullif(p_kit->>'store_id','')::uuid;
  if selected_store is null and method='delivery' then selected_store := (stores->0->>'id')::uuid; end if;
  if not exists (select 1 from jsonb_array_elements(stores) as branch where (branch->>'id')::uuid=selected_store)
  then raise exception 'Selecione uma unidade ativa.'; end if;

  if nullif(p_kit->>'preset','') is not null then
    select * into preset from public.gift_kit_presets k where k.id=p_kit->>'preset' and k.active
      and ids=(select array_agg(id order by id) from unnest(k.product_ids) as item(id));
    if not found then raise exception 'O kit pronto mudou. Revise os itens e o valor.'; end if;
  end if;
  price:=coalesce(preset.price,listed_total);
  return jsonb_build_object('ids',ids,'items',components,'price',price,'listed_total',listed_total,
    'preset',preset.id,'title',coalesce(preset.name,'Kit Presente'),
    'occasion',occasion,'method',method,'store_id',selected_store,'stores',stores,
    'store_name',(select s.name from public.store_locations s where s.id=selected_store),
    'address',nullif(delivery_address,''),'date',delivery_day,'message',card_message,
    'from',giver,'to',recipient,'style',card_style);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_order_with_gift_kits(p_customer_name text, p_customer_phone text, p_delivery_address text, p_payment_method text, p_items jsonb, p_notes text, p_kits jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  order_id uuid;
  buyer uuid := auth.uid();
  request jsonb;
  kit jsonb;
  kits jsonb := '[]'::jsonb;
  idx integer := 0;
  kits_total numeric(12,2) := 0;
  kits_subtotal numeric(12,2) := 0;
begin
  if buyer is null or private.can_use_account() is not true then
    raise exception 'Entre na sua conta para registrar o pedido.' using errcode='42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_typeof(p_kits) is distinct from 'array' then
    raise exception 'Sacola inválida.';
  end if;
  if jsonb_array_length(p_kits) not between 1 and 5 then raise exception 'Escolha até cinco kits por pedido.'; end if;

  -- Lock catalogue pricing and presets in stable order before computing charges.
  perform p.id from public.products p
  where p.id in (
    select component.id from jsonb_array_elements(p_kits) as k
      cross join lateral jsonb_array_elements_text(k->'ids') as component(id)
    union select v->>'id' from jsonb_array_elements(p_items) v
  ) order by p.id for share;
  perform k.id from public.gift_kit_presets k
  where k.id in (select v->>'preset' from jsonb_array_elements(p_kits) v) order by k.id for share;

  for request in select value from jsonb_array_elements(p_kits)
  loop
    kit := private.quote_gift_kit(request);
    if (request->>'price')::numeric is distinct from (kit->>'price')::numeric
       or request->>'store_id' is distinct from kit->>'store_id'
    then raise exception 'O preço ou a unidade do kit mudou. Revise o kit na sacola.'; end if;
    kits:=kits||jsonb_build_array(kit - 'stores');
    kits_total:=kits_total+(kit->>'price')::numeric;
    kits_subtotal:=kits_subtotal+greatest((kit->>'listed_total')::numeric,(kit->>'price')::numeric);
  end loop;

  if jsonb_array_length(p_items)>0 then
    order_id:=private.create_order(p_customer_name,p_customer_phone,p_delivery_address,p_payment_method,p_items,p_notes);
  else
    if length(trim(coalesce(p_customer_name,'')))<2
       or length(regexp_replace(coalesce(p_customer_phone,''),'[^0-9]','','g'))<10
       or length(trim(coalesce(p_delivery_address,'')))<8
       or p_payment_method is null or p_payment_method not in ('pix','dinheiro','cartao_entrega')
    then raise exception 'Confira os dados de contato e o pagamento.'; end if;
    insert into public.orders (user_id,customer_name,customer_phone,delivery_address,payment_method,notes,total_amount,subtotal_amount,discount_amount,sales_channel)
    values (buyer,trim(p_customer_name),regexp_replace(p_customer_phone,'[^0-9]','','g'),trim(p_delivery_address),p_payment_method,nullif(trim(coalesce(p_notes,'')),''),0,0,0,'online')
    returning id into order_id;
  end if;


  for kit in select value from jsonb_array_elements(kits)
  loop
    idx:=idx+1;
    insert into public.order_items (order_id, product_id, product_name, quantity, unit_price, list_unit_price, discount_amount, gift_kit_index)
    select order_id,c->>'id',c->>'name',1,(c->>'price')::numeric,(c->>'price')::numeric,0,idx
    from jsonb_array_elements(kit->'items') c;
  end loop;

  update public.orders o set gift_kits=kits, total_amount=o.total_amount+kits_total,
    subtotal_amount=coalesce(o.subtotal_amount,o.total_amount)+kits_subtotal,
    discount_amount=coalesce(o.discount_amount,0)+kits_subtotal-kits_total
  where o.id=order_id;
  return order_id;
end;
$function$;
