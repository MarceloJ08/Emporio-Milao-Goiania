const order = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const searchKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

export async function loadAdminProducts(client, columns, isCurrent = () => true) {
  const products = [];
  let cursor = null;
  while (isCurrent()) {
    let query = client.from('products').select(columns).order('id').limit(200);
    if (cursor !== null) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) return { error };
    if (!data?.length) return { data: products.sort((a,b)=>order.compare(a.name,b.name)) };
    const next = data.at(-1).id;
    if (typeof next !== 'string' || next === cursor) return { error: Error('Não foi possível percorrer o catálogo completo.') };
    products.push(...data);
    cursor = next;
  }
  return { data: [] };
}

export function matchesAdminProduct(product, filters, priceForDay) {
  const term = searchKey(filters.search).trim();
  const promotional = priceForDay(product) < Number(product.price)
    || Number(product.compare_at_price) > Number(product.price);
  return (!term || searchKey(product.name).includes(term) || searchKey(product.id).includes(term))
    && (!filters.category || product.category === filters.category)
    && (!filters.country || product.country === filters.country)
    && (!filters.publication || String(product.active) === filters.publication)
    && (!filters.promotion || String(promotional) === filters.promotion);
}

