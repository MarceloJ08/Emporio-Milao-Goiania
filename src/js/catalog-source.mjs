export const authProject = ["https://khbcqvuaqmzxlmaayfla.supabase.co", "sb_publishable_N_Hr_LRVWHs-zN7NU5zV7A_aZuU6Fu1"];
export const listingColumns='id,name,category,country,price,compare_at_price,promotion_day,promotion_price,description,image_url,image_alt,tipo_vinho,descricao_curta,categoria_kit,regiao_vinho,uvas,safra,produtor,ocasioes,harmoniza_com,estilo,corpo,taninos';

// Historical product records may still refer to the retired storefront.
const activeImageOrigin = 'https://emporio-milao-goiania.cromsolucoesdigitais.workers.dev/';
const retiredImageOrigin = 'https://emporio-milao-goiania.vercel.app/';
const localCatalogImage = /^\/src\/images\/(?:catalogo\/[a-z0-9][a-z0-9-]*\.webp|barca-velha-2004\.jpg)$/;

export function catalogImageUrl(value) {
  if (typeof value !== 'string' || !(value.startsWith(activeImageOrigin) || value.startsWith(retiredImageOrigin))) return value;
  const url = new URL(value);
  return localCatalogImage.test(url.pathname) ? url.pathname + url.search : null;
}
