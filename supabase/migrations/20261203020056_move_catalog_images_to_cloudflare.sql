-- Move storefront-hosted catalog images to the active Cloudflare Worker.
update public.products
set image_url = 'https://emporio-milao-goiania.cromsolucoesdigitais.workers.dev' ||
  substr(image_url, length('https://emporio-milao-goiania.vercel.app') + 1)
where image_url ~ '^https://emporio-milao-goiania[.]vercel[.]app/src/images/(catalogo/[a-z0-9][a-z0-9-]*[.]webp|barca-velha-2004[.]jpg)([?][^#]*)?(#.*)?$';
