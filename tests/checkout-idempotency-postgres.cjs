// Integration test for the previously seeded administrative proof database, cloned
// into a disposable emporio-checkout-proof-* cluster with the checkout migration applied.
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { delimiter, dirname } = require('node:path');

const db = 'emporio_admin_release_proof';
const host = '127.0.0.1';
const sqlPort = '55492';
const httpPort = '43198';
const psql = process.env.CHECKOUT_TEST_PSQL;
const postgrest = process.env.CHECKOUT_TEST_POSTGREST;
const secret = randomBytes(48).toString('hex');
const buyer = '00000000-0000-4000-8000-000000000007';
const otherBuyer = '00000000-0000-4000-8000-000000000008';

function query(sql) {
  return execFileSync(psql, ['-XqAtw', '-h', host, '-p', sqlPort, '-U', 'postgres', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', windowsHide: true }).trim();
}

function jwt(number, session = number) {
  const suffix = value => String(value).padStart(12, '0');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const claims = encode({ role: 'authenticated', sub: '00000000-0000-4000-8000-' + suffix(number),
    session_id: '70000000-0000-4000-8000-' + suffix(session),
    aal: 'aal1', amr: [{ method: 'password' }], exp: Math.floor(Date.now() / 1000) + 120 });
  const data = header + '.' + claims;
  return data + '.' + createHmac('sha256', secret).update(data).digest('base64url');
}

const origin = 'http://' + host + ':' + httpPort;
async function request(path, body, auth = 7, session = auth) {
  const response = await fetch(origin + path, {
    headers: {
      ...(auth ? { Authorization: 'Bearer ' + jwt(auth, session) } : {}),
      'Content-Type': 'application/json',
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12000),
  });
  return { status: response.status, data: await response.json() };
}
const rpc = (name, payload, auth, session) => request('/rpc/' + name, payload, auth, session);
const create = (payload, auth, session) => rpc('create_checkout_order', payload, auth, session);
const resolve = (id, close = false, auth = 7) =>
  rpc('resolve_checkout_order', { p_operation_id: id, p_close_if_missing: close }, auth);
const payload = (args = {}) => ({
  p_operation_id: randomUUID(),
  p_customer_name: 'Cliente Sintético Checkout',
  p_customer_phone: '62987654377',
  p_delivery_address: 'Rua Sintética, 123',
  p_payment_method: 'pix',
  p_items: [{ id: 'fixture-pin-item', quantity: 2 }],
  p_notes: null,
  p_kits: [],
  ...args,
});
function success(result) {
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.match(result.data, /^[0-9a-f-]{36}$/);
  return result.data;
}
function conflict(result) {
  assert.equal(result.status, 409);
  assert.equal(result.data.code, 'PT409');
  return result.data.message;
}

function snapshot() {
  return JSON.parse(query('select json_build_array(' +
    '(select count(*) from public.orders),(select count(*) from public.order_items),' +
    '(select count(*) from private.checkout_operations),(select count(*) from private.discount_pin_audit))'));
}

async function main() {
  assert.ok(psql && postgrest, 'Set CHECKOUT_TEST_PSQL and CHECKOUT_TEST_POSTGREST to local executables.');
  assert.match(query("select inet_server_addr()::text || '|' || current_setting('data_directory')"),
    /^127\.0\.0\.1(?:\/32)?\|.*[\\/]emporio-checkout-proof-[^\\/]+$/i);
  const baseline = snapshot();
  const preset = 'fixture-idem-' + randomUUID();
  assert.equal(query("select relrowsecurity from pg_class where oid='private.checkout_operations'::regclass"), 't');
  assert.equal(query("select has_table_privilege('authenticated','private.checkout_operations','SELECT')"), 'f');
  for (const signature of ['private.create_order(text,text,text,text,jsonb,text)',
    'private.create_order_with_gift_kits(text,text,text,text,jsonb,text,jsonb)']) {
    assert.equal(query("select has_function_privilege('authenticated','" + signature + "','EXECUTE')"), 'f');
  }
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(1000) }), 'Use an empty local PostgREST port.');
  const rest = spawn(postgrest, [], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, PATH: dirname(psql) + delimiter + process.env.PATH,
      PGRST_DB_URI: 'postgresql://emporio_rest_authenticator@127.0.0.1:' + sqlPort + '/' + db,
      PGRST_DB_ANON_ROLE: 'anon', PGRST_DB_SCHEMAS: 'public', PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions',
      PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: host, PGRST_SERVER_PORT: httpPort } });
  let startupLog = '';
  rest.stderr.on('data', chunk => { startupLog += chunk; });

  try {
    for (let i = 0; ; i++) {
      if (rest.exitCode !== null || i === 50) throw new Error('Local API unavailable (' + rest.exitCode + '): ' + startupLog);
      try {
        if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) break;
      } catch {}
      await new Promise(done => setTimeout(done, 100));
    }

    const normal = payload();
    const original = success(await create(normal));
    assert.deepEqual(await resolve(normal.p_operation_id), { status: 200, data: original });
    assert.equal(success(await create(normal)), original);

    const parallel = payload();
    const matchingIds = await Promise.all(Array.from({ length: 6 }, () => create(parallel)));
    const parallelId = success(matchingIds[0]);
    assert.ok(matchingIds.every(result => success(result) === parallelId));

    const lost = payload();
    const responseNotRead = await fetch(origin + '/rpc/create_checkout_order', {
      method: 'POST', headers: { Authorization: 'Bearer ' + jwt(7), 'Content-Type': 'application/json' },
      body: JSON.stringify(lost), signal: AbortSignal.timeout(12000),
    });
    assert.equal(responseNotRead.status, 200);
    await responseNotRead.body.cancel();
    const lostId = success(await create(lost));
    assert.deepEqual(await resolve(lost.p_operation_id, true), { status: 200, data: lostId });

    const otherKey = payload();
    const distinctId = success(await create(otherKey));
    assert.equal(new Set([original, parallelId, lostId, distinctId]).size, 4);

    const difference = conflict(await create({ ...normal, p_items: [{ id: 'fixture-pin-item', quantity: 3 }] }));
    assert.equal(conflict(await create(normal, 8)), difference);
    assert.deepEqual(await resolve(normal.p_operation_id, false, 8), { status: 200, data: null });
    assert.equal(conflict(await resolve(normal.p_operation_id, true, 8)), difference);
    const foreignOrder = success(await create(payload(), 8));
    assert.deepEqual(await request('/orders?select=id&id=eq.' + original, null, 8), { status: 200, data: [] });
    assert.ok([401, 403, 404].includes((await create(normal, 0)).status));
    assert.equal((await create(normal, 1)).status, 403, 'Staff without AAL2');
    assert.equal((await create(normal, 7, 8)).status, 403, 'Session belongs to another identity');

    const invalid = payload({ p_items: [{ id: 'fixture-inactive', quantity: 1 }] });
    assert.equal((await create(invalid)).status, 400);
    assert.equal(query("select count(*) from private.checkout_operations where operation_id='" + invalid.p_operation_id + "'"), '0');
    const repaired = success(await create({ ...normal, p_operation_id: invalid.p_operation_id }));

    const closed = payload();
    assert.deepEqual(await resolve(closed.p_operation_id, true), { status: 200, data: null });
    assert.equal(conflict(await create(closed)), difference);
    const race = payload();
    const [createRace, closeRace] = await Promise.all([create(race), resolve(race.p_operation_id, true)]);
    assert.equal(closeRace.status, 200);
    const raceId = closeRace.data;
    if (raceId) assert.equal(success(createRace), raceId);
    else assert.equal(conflict(createRace), difference);

    const kit = { ids: ['fixture-kit-wine', 'fixture-kit-wrapper'], price: 55,
      method: 'pickup', occasion: 'aniversario', style: 'classico', message: 'Teste isolado' };
    query("insert into public.gift_kit_presets(id,name,product_ids,price,active) values ('" + preset +
      "','Kit Checkout Fixture',array['fixture-kit-wine','fixture-kit-wrapper'],48,true)");
    const kitOnly = payload({ p_items: [], p_kits: [{ ...kit, preset, price: 48 }],
      p_delivery_address: 'Retirada a combinar pelo WhatsApp' });
    const kitOrder = success(await create(kitOnly));
    assert.equal(success(await create(kitOnly)), kitOrder);
    assert.equal(conflict(await create({ ...kitOnly, p_kits: [{ ...kitOnly.p_kits[0], message: 'Mudou' }] })), difference);
    const mixed = payload({ p_kits: [kit], p_items: [...normal.p_items, { id: 'fixture-pin-budget', quantity: 1 }] });
    const mixedOrder = success(await create(mixed));
    assert.equal(success(await create({ ...mixed, p_items: [...mixed.p_items].reverse() })), mixedOrder);

    const { p_operation_id, p_kits, ...oldStandard } = normal;
    assert.equal((await rpc('create_order', oldStandard)).status, 409);
    assert.equal((await rpc('create_order_with_gift_kits', { ...oldStandard, p_kits: [kit] })).status, 409);

    const standard = [original, parallelId, lostId, distinctId, foreignOrder, repaired, ...(raceId ? [raceId] : [])];
    const totals = Object.fromEntries([...standard.map(id => [id, [2500, 2500, 1, 2, 0]]),
      [kitOrder, [55, 48, 2, 2, 1]], [mixedOrder, [3055, 3055, 4, 5, 1]]]);
    const ids = Object.keys(totals).map(id => "'" + id + "'").join(',');
    const rows = JSON.parse(query("select jsonb_agg(summary) from (" +
      'select o.id,o.user_id,o.sales_channel,o.payment_status,o.payment_method,o.subtotal_amount,o.total_amount,' +
      'coalesce(o.discount_amount,0) as discount,o.receipt_amount,o.refunded_at,' +
      'jsonb_array_length(o.gift_kits) as kits,count(i.id)::int as lines,sum(i.quantity)::int as units,' +
      'count(i.gift_kit_index)::int as kit_lines,' +
      'sum(i.unit_price*i.quantity) as line_total,count(distinct op.operation_id)::int as links ' +
      'from public.orders o join public.order_items i on i.order_id=o.id ' +
      'left join private.checkout_operations op on op.order_id=o.id and op.buyer_id=o.user_id ' +
      'where o.id in (' + ids + ') group by o.id) summary'));
    assert.equal(rows.length, Object.keys(totals).length);
    for (const row of rows) {
      const [subtotal, total, lines, units, kits] = totals[row.id];
      assert.deepEqual([row.subtotal_amount, row.total_amount, row.lines, row.units, row.kits],
        [subtotal, total, lines, units, kits]);
      assert.deepEqual([row.user_id, row.sales_channel, row.payment_status, row.payment_method, row.discount,
        row.receipt_amount, row.refunded_at, row.kit_lines, row.line_total, row.links],
        [row.id === foreignOrder ? otherBuyer : buyer, 'online', 'pending', 'pix', subtotal - total, null, null, kits * 2, subtotal, 1]);
    }
    const items = rows.reduce((sum, row) => sum + row.lines, 0);
    const after = snapshot();
    assert.deepEqual(after.map((count, index) => count - baseline[index]),
      [rows.length, items, rows.length + (raceId ? 1 : 2), 0]);
    console.log(JSON.stringify({ pass: 'PostgreSQL 17 + PostgREST', simultaneousRequests: matchingIds.length,
      uniqueOrdersAmongConcurrentRetries: 1, authorizedBuyers: 2, legacyWrites: 0,
      confirmedOrders: rows.length, orderItems: items,
      integrityVerified: 'line totals, kit indices, order ownership, Pix pending, zero receipts/refunds and no new PIN audit',
      simpleOrderBrl: 2500, discountedKitBrl: 48, kitDiscountBrl: 7, mixedBrl: 3055, closeRaceWinner: raceId ? 'create' : 'close' }));
  } finally {
    query("delete from public.gift_kit_presets where id='" + preset + "'");
    const stop = once(rest, 'exit');
    if (rest.exitCode === null) {
      rest.kill();
      await stop;
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
