-- Rewrite technical import summaries from each wine's registered facts.
with catalog_facts as (
  select id, name, tipo_vinho::text as kind, lower(name) as label,
         coalesce(nullif(btrim(regiao_vinho), ''),
           nullif(btrim(substring(descricao_longa from 'Origem: ([^.]+)')), ''),
           case when description like '%|%' then nullif(btrim(split_part(description, '|', 1)), '') end,
           nullif(btrim(country), '')) as origin,
         nullif(array_to_string(uvas, ', '), '') as grapes,
         descricao_curta, descricao_longa
  from public.products
  where tipo_vinho is not null and not coalesce(descricao_revisada, false)
), descriptions as (
  select id, name, descricao_curta, descricao_longa,
         concat_ws(' ', case
           when kind = 'fortificado' and label ~ '\m(tawny|ruby|lbv|vintage)\M'
             then 'Vinho do Porto ' || upper(substring(label from '\m(tawny|ruby|lbv|vintage)\M'))
           when label ~ '(sem álcool|desalcooliz|zero álcool)' and kind = 'espumante' then 'Espumante sem álcool'
           when label ~ '(sem álcool|desalcooliz|zero álcool)' and kind = 'tinto' then 'Vinho tinto desalcoolizado'
           when kind = 'espumante' then
             case when lower(coalesce(origin, '')) = 'champagne' or label like '%champagne%' then 'Champagne' else 'Espumante' end ||
             case when label ~ '\mbrut nature\M' then ' Brut Nature' when label ~ '\mextra[ -]brut\M' then ' Extra Brut'
                  when label ~ '\mbrut\M' then ' Brut' when label ~ '\mdemi[ -]sec\M' then ' Demi-sec'
                  when label ~ '\mextra[ -]dry\M' then ' Extra Dry' else '' end
           when kind = 'tinto' then 'Vinho tinto' when kind = 'branco' then 'Vinho branco'
           when kind = 'rose' then 'Vinho rosé' when kind = 'fortificado' then 'Vinho fortificado'
           when kind = 'sobremesa' then 'Vinho de sobremesa' else 'Vinho' end ||
           case when origin is not null and lower(origin) <> 'champagne' then ' · ' || origin else '' end || '.',
           case when grapes is not null then 'Elaborado com ' || grapes || '.' end) as copy
  from catalog_facts
)
update public.products p
set descricao_curta = case when nullif(btrim(d.descricao_curta), '') is null or strpos(d.descricao_curta, '|') > 0 then d.copy else p.descricao_curta end,
    descricao_longa = case when nullif(btrim(d.descricao_longa), '') is null then d.copy else p.descricao_longa end
from descriptions d
where p.id = d.id and (nullif(btrim(d.descricao_curta), '') is null or strpos(d.descricao_curta, '|') > 0 or nullif(btrim(d.descricao_longa), '') is null);
