import { saleRegistrationOutcome } from './sales-feedback.mjs';

const storageKey = sellerId => 'milao_sale_operation_' + sellerId;
const storageProblem = 'Não foi possível proteger o registro da venda neste navegador. Confira o histórico e procure a administração.';
const operationPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

async function fingerprint(crypto, id, payload) {
  const { p_discount_pin, p_items, ...fields } = payload;
  const items = p_items.map(item => JSON.stringify(canonical(item))).sort();
  const bytes = new TextEncoder().encode(JSON.stringify([id, canonical(fields), items]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function hasPendingSaleOperation(sellerId, environment = globalThis) {
  try {
    return Boolean(sellerId && environment.localStorage.getItem(storageKey(sellerId)));
  } catch {
    return false;
  }
}

export async function registerSaleOperation(sellerId, payload, send, confirmPending, environment = globalThis) {
  try {
    const { crypto, localStorage, navigator } = environment;
    if (!sellerId || !crypto?.subtle || !navigator?.locks) return { message: storageProblem };
    const key = storageKey(sellerId);
    return await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock) return { message: 'Já existe um registro de venda em andamento neste navegador.' };

      const raw = localStorage.getItem(key);
      const pending = raw === null ? null : JSON.parse(raw);
      if (raw !== null && (!operationPattern.test(pending?.id ?? '') || !/^[0-9a-f]{64}$/.test(pending?.fingerprint ?? ''))) {
        return { message: storageProblem, showHistory: true };
      }
      const id = pending?.id ?? crypto.randomUUID();
      const digest = await fingerprint(crypto, id, payload);
      if (pending && pending.fingerprint !== digest) {
        return {
          message: 'Há uma venda sem confirmação. Confira o histórico e recupere os dados originais antes de registrar novamente.',
          showHistory: true,
        };
      }
      if (pending && !confirmPending()) return { showHistory: true };
      if (!pending) localStorage.setItem(key, JSON.stringify({ id, fingerprint: digest }));

      let result;
      try {
        result = await send({ ...payload, p_operation_id: id });
      } catch (error) {
        result = { error };
      }

      const outcome = saleRegistrationOutcome(result);
      if (outcome.orderId || (!pending && !outcome.uncertain)) {
        // Uma falha ao limpar deixa a chave disponível para recuperação segura.
        try { localStorage.removeItem(key); } catch {}
      }
      return outcome;
    });
  } catch {
    return { message: storageProblem, showHistory: true };
  }
}
