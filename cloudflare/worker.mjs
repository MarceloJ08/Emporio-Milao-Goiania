import catalog from '../api/catalog.mjs';

const staticHeaders = {
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

function catalogResponse(response) {
  const headers = new Headers(response.headers);
  headers.delete('Vercel-CDN-Cache-Control');
  for (const [name, value] of Object.entries(staticHeaders)) headers.set(name, value);
  if (response.ok) headers.set('Cache-Control', 'public, max-age=15');
  return new Response(response.body, {status: response.status, headers});
}

async function fetchCatalog(request, url, ctx) {
  if (request.method !== 'GET' || url.search) return catalogResponse(await catalog.fetch(request));

  const cache = caches.default;
  const cacheKey = new Request(url.origin + '/api/catalog');
  const cached = await cache.match(cacheKey).catch(() => undefined);
  if (cached) return catalogResponse(cached);

  const response = catalogResponse(await catalog.fetch(request));
  if (response.status === 200) {
    const copy = response.clone();
    copy.headers.set('Cache-Control', 'public, max-age=60');
    ctx.waitUntil(cache.put(cacheKey, copy).catch(() => {}));
  }
  return response;
}

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/catalog') return fetchCatalog(request, url, ctx);
    if (url.pathname === '/visual-anterior') {
      url.pathname = '/';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return env.ASSETS.fetch(request);
  },
};
