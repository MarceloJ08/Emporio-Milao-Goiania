-- Use the shop's single standard packaging for every kit.
CREATE OR REPLACE FUNCTION private.quote_gift_kit(p_kit jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  ids text[];
  fixed_package text;
  components jsonb;

  listed_total numeric(12,2);
  price numeric(12,2);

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
  if jsonb_array_length(p_kit->'ids') not between 1 and 6 then raise exception 'Seleção do kit inválida.'; end if;
  select array_agg(id order by id) into ids from jsonb_array_elements_text(p_kit->'ids') as item(id);
  if cardinality(ids) <> (select count(distinct id) from unnest(ids) as item(id)) then
    raise exception 'Escolha produtos diferentes no kit.';
  end if;
  select pack.id into fixed_package from public.products pack
  where pack.active and pack.elegivel_kit and pack.categoria_kit='embalagem'
    and private.effective_catalog_price(pack.price,pack.promotion_day,pack.promotion_price)>0
  order by pack.id collate "C" limit 1;
  if exists (
    select 1 from public.products pack
    where pack.id=any(ids) and pack.categoria_kit='embalagem'
      and pack.id is distinct from fixed_package
  ) then raise exception 'A embalagem do kit é fixa. Revise os itens do kit.'; end if;
  if fixed_package is not null and not (fixed_package=any(ids)) then
    select array_agg(id order by id) into ids from unnest(array_append(ids,fixed_package)) as item(id);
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
    and count(*) filter (where p.categoria_kit='embalagem') = case when fixed_package is null then 0 else 1 end
    and count(*) filter (where p.categoria_kit in ('queijo','petisco'))<=2
    and count(*) filter (where p.categoria_kit in ('acessorio','doce'))<=1;
  if components is null then raise exception 'Revise os itens, o vinho e a embalagem do kit.'; end if;

  if nullif(p_kit->>'preset','') is not null then
    select * into preset from public.gift_kit_presets k where k.id=p_kit->>'preset' and k.active
      and ids=(select array_agg(id order by id) from unnest(k.product_ids) as item(id));
    if not found then raise exception 'O kit pronto mudou. Revise os itens e o valor.'; end if;
  end if;
  price:=coalesce(preset.price,listed_total);
  return jsonb_build_object('ids',ids,'items',components,'price',price,'listed_total',listed_total,
    'packaging_label','Embalagem padrão do kit',
    'preset',preset.id,'title',coalesce(preset.name,'Kit Presente'),
    'occasion',occasion,'method',method,
    'address',nullif(delivery_address,''),'date',delivery_day,'message',card_message,
    'from',giver,'to',recipient,'style',card_style);
end;
$function$
