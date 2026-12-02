export class CheckoutOperationError extends Error {}

const pendingMessage = 'O resultado do pedido ainda é desconhecido. Tente novamente com a mesma sacola ou resolva a tentativa pendente.';
const rolledBack = new Set(['P0001', '22023', '22P02', '22001', '42501']);
const storageKey = buyer => 'milao_checkout_operation_' + buyer;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function read(storage, key) {
  return JSON.parse(storage.getItem(key));
}

export function hasPendingCheckout(buyer, environment = globalThis) {
  try {
    const entry = buyer && read(environment.localStorage, storageKey(buyer));
    return Boolean(entry && !entry.confirmed);
  } catch {
    return false;
  }
}

async function withCheckoutLock(buyer, environment, callback) {
  const { navigator, localStorage, crypto } = environment;
  if (!buyer || !navigator?.locks || !localStorage || !crypto?.subtle) {
    throw new CheckoutOperationError('Não foi possível proteger o envio. Use um navegador atualizado para registrar o pedido.');
  }
  const key = storageKey(buyer);
  return navigator.locks.request(key, { ifAvailable: true }, lock => {
    if (!lock) throw new CheckoutOperationError('Uma finalização está em andamento. Aguarde antes de tentar novamente.');
    return callback(localStorage, key, crypto);
  });
}

async function fingerprint(crypto, id, payload) {
  const value = canonical(payload);
  value.p_items.sort((first, second) => {
    const a = JSON.stringify(first);
    const b = JSON.stringify(second);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([id, value])));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function registerCheckoutOperation(buyer, payload, { prepare, send, lookup, confirmNew }, environment = globalThis) {
  return withCheckoutLock(buyer, environment, async (storage, key, crypto) => {
    let operation = read(storage, key);
    const pending = operation && !operation.confirmed;
    const matches = operation && operation.fingerprint === await fingerprint(crypto, operation.id, payload);
    const finish = id => {
      try {
        storage.setItem(key, JSON.stringify({ ...operation, confirmed: true }));
      } catch {
        // The persisted pending key already protects subsequent retries.
      }
      return id;
    };

    if (pending) {
      if (!matches) throw new CheckoutOperationError('Os dados mudaram. Resolva a tentativa de checkout pendente antes de registrar outro pedido.');
      let response;
      try { response = await lookup({ p_operation_id: operation.id }); }
      catch { throw new CheckoutOperationError(pendingMessage); }
      const { data, error } = response;
      if (error) throw new CheckoutOperationError(pendingMessage);
      if (data) return finish(data);
    } else if (matches && !confirmNew()) {
      return null;
    }

    await prepare();
    if (!pending) {
      const id = crypto.randomUUID();
      operation = { id, fingerprint: await fingerprint(crypto, id, payload), confirmed: false };
      try {
        storage.setItem(key, JSON.stringify(operation));
      } catch {
        throw new CheckoutOperationError('Não foi possível guardar a tentativa neste navegador. O pedido ainda não foi enviado.');
      }
    }
    let result;
    try {
      result = await send({ ...payload, p_operation_id: operation.id });
    } catch {
      throw new CheckoutOperationError(pendingMessage);
    }
    if (result.error || !result.data) {
      if (result.error?.code === 'PT503') {
        throw new CheckoutOperationError('O checkout está temporariamente pausado. Consulte Meus pedidos antes de tentar novamente.');
      }
      if (result.error?.code === 'PGRST202') {
        throw new CheckoutOperationError('Atualize a página e consulte Meus pedidos antes de tentar novamente.');
      }
      if (!pending && rolledBack.has(result.error?.code)) {
        storage.removeItem(key);
        throw new CheckoutOperationError('O pedido não foi registrado. Revise a sacola e seus dados antes de tentar novamente.');
      }
      throw new CheckoutOperationError(pendingMessage);
    }
    return finish(result.data);
  });
}

export async function resolveCheckoutOperation(buyer, lookup, environment = globalThis) {
  return withCheckoutLock(buyer, environment, async (storage, key) => {
    const operation = read(storage, key);
    if (!operation || operation.confirmed) return null;
    const { data, error } = await lookup({ p_operation_id: operation.id, p_close_if_missing: true });
    if (error) throw new CheckoutOperationError(pendingMessage);
    if (data) storage.setItem(key, JSON.stringify({ ...operation, confirmed: true }));
    else storage.removeItem(key);
    return data;
  });
}
