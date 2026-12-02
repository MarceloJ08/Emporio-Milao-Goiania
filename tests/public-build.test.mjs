import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFile, readdir, stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import worker from '../cloudflare/worker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = JSON.parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));

test('publica somente o artefato estático e preserva as rotas públicas', async (t) => {
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, true);
  assert.equal(config.routes, undefined);
  assert.equal(config.assets.directory, './public-build');
  assert.equal(config.assets.not_found_handling, 'none');
  execFileSync(process.execPath, ['scripts/build-public.mjs'], {cwd: root});
  const output = join(root, config.assets.directory);
  assert.deepEqual((await readdir(output)).sort(), ['_headers', 'index.html', 'src']);

  const image = (await readdir(join(output, 'src/images/catalogo')))[0];
  const pages = ['/', '/visual-anterior', '/src/css/styles.css', '/src/js/app.js',
    '/src/entrada/intro.js', '/src/js/sale-receipt.mjs', '/src/js/checkout-operation.mjs', '/src/images/catalogo/' + image];
  const app = await readFile(join(output, 'src/js/app.js'), 'utf8');
  if (app.includes("'./admin-products.mjs'")) pages.push('/src/js/admin-products.mjs');
  const privateUrls = ['/tests/sale-browser-fixture.mjs', '/tests/sale-idempotency-postgres.cjs',
    '/tests/public-build.test.mjs', '/tests/checkout-operation.test.mjs', '/tests/checkout-idempotency-postgres.cjs',
    '/supabase/migrations/20261202160000_online_checkout_idempotency.sql', '/scripts/build-public.mjs', '/docs/SECURITY.md',
    '/supabase/migrations/20261201173000_admin_finance_recorded_refunds.sql', '/backups/production.7z',
    '/.git/config', '/.env', '/fixture-admin-client.mjs', '/reset', '/api/reset', '/api/catalog.mjs'];
  const httpFetch = globalThis.fetch;

  // Serves only the artifact. Catalog requests use a synthetic upstream in this test.
  let upstreamFails = false;
  const upstream = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(new URL(url).pathname, '/rest/v1/products');
    return upstreamFails ? new Response(null, {status:503}) : Response.json([]);
  });
  const cache = new Map();
  const pending = [];
  const previousCaches = globalThis.caches;
  globalThis.caches = {default: {
    async match(key) { return cache.get(key.url)?.clone(); },
    async put(key, response) { cache.set(key.url, response); },
  }};
  t.after(() => { globalThis.caches = previousCaches; });

  const env = {ASSETS: {async fetch(request) {
    const {pathname} = new URL(request.url);
    const path = pathname === '/' ? '/index.html' : pathname;
    try {
      const file = join(output, path);
      if (!(await stat(file)).isFile()) return new Response(null, {status:404});
      return new Response(await readFile(file));
    } catch {
      return new Response(null, {status:404});
    }
  }}};
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1:' + server.address().port);
    const result = await worker.fetch(new Request(url, {method: request.method}), env,
      {waitUntil: task => pending.push(task)});
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const path of pages) {
    const response = await httpFetch(origin + path);
    assert.equal(response.status, 200, path);
    await response.arrayBuffer();
  }
  for (const path of privateUrls) {
    assert.equal((await httpFetch(origin + path)).status, 404, path);
  }
  const result = await httpFetch(origin + '/api/catalog');
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), []);
  assert.equal(result.headers.get('cache-control'), 'public, max-age=15');
  assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
  await Promise.all(pending);
  assert.equal([...cache.values()][0].headers.get('cache-control'), 'public, max-age=60');
  upstreamFails = true;
  assert.deepEqual(await (await httpFetch(origin + '/api/catalog')).json(), []);
  assert.equal(upstream.mock.callCount(), 1);
  cache.clear();
  const unavailable = await httpFetch(origin + '/api/catalog');
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await unavailable.json(), {error:'Catálogo indisponível no momento.'});
  assert.equal(cache.size, 0);
  assert.equal((await httpFetch(origin + '/api/catalog?offset=1')).status, 400);
  assert.equal((await httpFetch(origin + '/api/catalog', {method: 'HEAD'})).status, 405);
});
