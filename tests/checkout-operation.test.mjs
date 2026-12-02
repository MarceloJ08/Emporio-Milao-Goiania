import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { hasPendingCheckout, registerCheckoutOperation, resolveCheckoutOperation } from '../src/js/checkout-operation.mjs';

function harness() {
  const values = new Map();
  const locks = new Set();
  const saved = new Map();
  const calls = [];
  const environment = {
    crypto: webcrypto,
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    navigator: { locks: { async request(key, options, callback) {
      if (locks.has(key)) return callback(null);
      locks.add(key);
      try { return await callback({ name: key }); }
      finally { locks.delete(key); }
    } } },
  };
  const hooks = {
    prepare: async () => {},
    send: async ({ p_operation_id: id }) => {
      calls.push(id);
      saved.set(id, 'order-' + id);
      return { data: saved.get(id) };
    },
    lookup: async ({ p_operation_id: id }) => ({ data: saved.get(id) ?? null }),
    confirmNew: () => false,
  };
  const payload = { p_customer_name: 'Synthetic Buyer', p_customer_phone: '62991112222',
    p_items: [{ id: 'a', quantity: 2 }, { id: 'b', quantity: 1 }], p_kits: [], p_notes: 'Synthetic note' };
  return { values, hooks, payload, calls, environment,
    submit: (buyer = 'buyer-a', data = payload, activeHooks = hooks, browser = environment) =>
      registerCheckoutOperation(buyer, data, activeHooks, browser) };
}

test('consecutive and simultaneous submissions need explicit intent for an identical new purchase', async () => {
  const { submit, calls, hooks, payload } = harness();
  const first = submit();
  await assert.rejects(submit(), /finalização está em andamento/);
  const original = await first;
  assert.equal(await submit(), null);
  assert.equal(calls.length, 1);
  const newOrder = await submit('buyer-a', payload, { ...hooks, confirmNew: () => true });
  assert.notEqual(newOrder, original);
  assert.notEqual(calls[0], calls[1]);
});

test('loss after commit and page reload recover the ID before catalog validation', async () => {
  const { submit, calls, hooks, payload, environment, values } = harness();
  await assert.rejects(submit('buyer-a', payload, { ...hooks, send: async args => {
    await hooks.send(args);
    throw new TypeError('network failure');
  } }), /resultado do pedido ainda é desconhecido/);
  assert.equal(hasPendingCheckout('buyer-a', environment), true);
  assert.equal(hasPendingCheckout('buyer-b', environment), false);
  assert.match([...values.values()][0], /"fingerprint":"[0-9a-f]{64}"/);
  assert.doesNotMatch([...values.values()][0], /Synthetic|62991112222/);
  const recovered = await submit('buyer-a', { ...payload, p_items: [...payload.p_items].reverse() },
    { ...hooks, prepare: async () => assert.fail('recovery must precede price and availability checks') },
    { ...environment });
  assert.equal(recovered, 'order-' + calls[0]);
  assert.equal(calls.length, 1);
  assert.equal(hasPendingCheckout('buyer-a', environment), false);
});

test('retry after loss before commit uses the same key; a changed cart is blocked', async () => {
  const { submit, calls, hooks, payload, environment } = harness();
  let key;
  await assert.rejects(submit('buyer-a', payload, { ...hooks, send: async args => {
    key = args.p_operation_id;
    return { error: { code: '503' } };
  } }), /resultado do pedido ainda é desconhecido/);
  await assert.rejects(submit('buyer-a', { ...payload, p_notes: 'changed' }), /Os dados mudaram/);
  assert.equal(calls.length, 0);
  assert.equal(await submit(), 'order-' + key);
  assert.deepEqual(calls, [key]);
  assert.equal(hasPendingCheckout('buyer-a', environment), false);
});

test('intentional recovery can close a missing checkout and start a new key', async () => {
  const { submit, calls, hooks, payload, environment } = harness();
  let key;
  await assert.rejects(submit('buyer-a', payload, { ...hooks, send: async args => {
    key = args.p_operation_id;
    throw new TypeError('lost');
  } }));
  const id = await resolveCheckoutOperation('buyer-a', async args => {
    assert.deepEqual(args, { p_operation_id: key, p_close_if_missing: true });
    return { data: null };
  }, environment);
  assert.equal(id, null);
  assert.equal(hasPendingCheckout('buyer-a', environment), false);
  await submit();
  assert.notEqual(calls[0], key);
});

test('a definitive rollback allows edits and independent buyers use different keys', async () => {
  const { submit, calls, hooks, payload, environment } = harness();
  await assert.rejects(submit('buyer-a', payload, { ...hooks,
    send: async () => ({ error: { code: 'P0001' } }),
  }), /não foi registrado/);
  assert.equal(hasPendingCheckout('buyer-a', environment), false);
  await Promise.all([submit('buyer-a', { ...payload, p_notes: 'fixed' }), submit('buyer-b')]);
  assert.equal(new Set(calls).size, 2);
});

test('a browser that cannot safely persist the key does not send an order', async () => {
  const { submit, calls, hooks, payload, environment } = harness();
  await assert.rejects(submit('buyer-a', payload, hooks, { ...environment,
    localStorage: { ...environment.localStorage, setItem: () => { throw new Error('storage full'); } },
  }), /Não foi possível guardar/);
  assert.equal(calls.length, 0);
});

test('maintenance and stale checkout show safe guidance and keep the operation key', async () => {
  for (const [code, message] of [['PT503', /checkout está temporariamente pausado/],
    ['PGRST202', /Atualize a página e consulte Meus pedidos/]]) {
    const { submit, hooks, payload, environment } = harness();
    await assert.rejects(submit('buyer-a', payload, { ...hooks, send: async () => ({ error: { code } }) }), message);
    assert.equal(hasPendingCheckout('buyer-a', environment), true);
  }
});
