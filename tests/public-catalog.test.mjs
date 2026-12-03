import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../api/catalog.mjs';

test('public catalog only fetches published fields and serves historical images locally',async t=>{
  const legacy = 'https://emporio-milao-goiania.vercel.app';
  const current = 'https://emporio-milao-goiania.cromsolucoesdigitais.workers.dev';
  const local = '/src/images/catalogo/wine-one.webp';
  const bottle = '/src/images/barca-velha-2004.jpg';
  const storage = 'https://example.supabase.co/storage/v1/object/public/product-images/wine.jpg';
  const unrelated = 'https://example.test/src/images/catalogo/wine-one.webp';
  const images = [legacy+local, legacy+bottle+'?rev=1', storage, unrelated, legacy+'/docs/internal.webp', current+local+'?rev=2'];
  const products = images.map((image_url, index) => ({id:String(index),name:'Wine',price:40,image_url}));
  const fetchMock=t.mock.method(globalThis,'fetch',async (url,{headers})=>{
    assert.equal(url.pathname,'/rest/v1/products');
    assert.equal(url.searchParams.get('active'),'eq.true');
    assert.match(url.searchParams.get('select'),/image_url/);
    assert.doesNotMatch(url.searchParams.get('select'),/user|email|phone|stock/);
    assert.ok(headers.apikey.startsWith('sb_publishable_'));
    return Response.json(products);
  });
  const response=await catalog.fetch(new Request('https://example.test/api/catalog'));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'public, max-age=15');
  const rows = await response.json();
  assert.deepEqual(rows.map(p => p.image_url), [local, bottle+'?rev=1', storage, unrelated, null, local+'?rev=2']);
  assert.deepEqual(rows.map(({image_url, ...product}) => product), products.map(({image_url, ...product}) => product));
  assert.equal(fetchMock.mock.callCount(),1);
});
