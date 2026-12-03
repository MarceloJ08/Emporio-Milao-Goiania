-- Add published producer ageing data, preserving any existing production notes.
with producer_facts(id, ageing, source) as (values
  ('cardapio-chac-chac-malbec-2025', '6 meses em carvalho francês e americano, de tosta suave.', 'https://www.lasperdices.com/chac-chac-malbec-x750/p'),
  ('cardapio-chac-chac-cabernet-franc-2025', '6 meses em carvalho francês de tosta suave.', 'https://www.lasperdices.com/chac-chac-cabernet-franc-3x750/p'),
  ('cardapio-chac-chac-sauvignon-blanc-2025', 'Menos de 6 meses, conforme a ficha geral do produtor.', 'https://www.lasperdices.com/chac-chac-sauvignon-blanc-3x750/p'),
  ('cardapio-las-perdices-malbec', '8 meses em carvalho francês e americano.', 'https://www.lasperdices.com/las-perdices-malbec-12x375/p'),
  ('cardapio-las-perdices-cabernet-sauvignon-2024', '8 meses em carvalho francês e americano.', 'https://www.lasperdices.com/las-perdices-cabernet-sauvignon-6x750/p'),
  ('cardapio-las-perdices-don-juan-reserva-2020', '18 meses em barricas novas de carvalho francês e americano, seguidos de 1 ano em garrafa, conforme a ficha geral do produtor.', 'https://www.lasperdices.com/don-juan-blend-4x750/p'),
  ('cardapio-las-perdices-reserva-chardonnay', '6 meses em barricas de carvalho francês de tosta suave.', 'https://www.lasperdices.com/las-perdices-reserva-chardonnay-6x750/p'),
  ('cardapio-las-perdices-reserva-bonarda', '12 meses em barricas de carvalho francês e americano.', 'https://www.lasperdices.com/las-perdices-reserva-bonarda-3x750/p'),
  ('cardapio-las-perdices-reserva-malbec-2023', '12 meses em barricas de carvalho francês e americano, conforme a ficha geral do produtor.', 'https://www.lasperdices.com/las-perdices-reserva-malbec-6x750/p'),
  ('cardapio-las-perdices-reserva-pinot-noir', '12 meses em barricas de carvalho.', 'https://www.lasperdices.com/las-perdices-reserva-pinot-noir-6x750/p'),
  ('cardapio-las-perdices-reserva-cabernet-sauvignon', '12 meses em barricas de carvalho francês e americano.', 'https://www.lasperdices.com/las-perdices-reserva--cabernet-sauvignon-3x750/p'),
  ('cardapio-las-perdices-red-blend', '8 meses em carvalho francês e americano de tosta suave.', 'https://www.lasperdices.com/las-perdices-red-blend-6x750/p'),
  ('cardapio-las-perdices-tinamu', '24 meses em barricas novas de carvalho francês e americano, seguidos de 1 ano em garrafa.', 'https://www.lasperdices.com/tinamu-blend-6x750/p'),
  ('cardapio-ala-colorada-ancellotta-las-perdices', '15 meses em barricas de carvalho francês e americano.', 'https://www.lasperdices.com/ala-colorada-ancellota-6x750/p'),
  ('cardapio-ala-colorada-cabernet-franc-las-perdices', '12 meses em barricas de carvalho francês, seguidos de 12 meses em garrafa.', 'https://www.lasperdices.com/ala-colorada-cabernet-franc-6x750/p'),
  ('cardapio-u-by-undurraga-valle-central-cabernet-sauvignon-2025', '2 a 5 meses em tanques de aço inoxidável, conforme a ficha geral da linha varietal.', 'https://undurraga.cl/wp-content/uploads/2023/10/FT-U-DE-UNDU-CABERNET-SAUVIGNON-scr.pdf')
)
update public.products p
set amadurecimento=v.ageing, fonte_ficha=coalesce(nullif(btrim(p.fonte_ficha),''),v.source)
from producer_facts v
where p.id=v.id and p.tipo_vinho is not null
  and nullif(btrim(p.amadurecimento),'') is null
  and nullif(btrim(p.madeira),'') is null;
