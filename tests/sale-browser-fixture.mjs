import { webcrypto } from 'node:crypto';

export function browserStorage() {
  const values = new Map();
  const locks = new Set();
  return {
    values,
    crypto: webcrypto,
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    navigator: { locks: { async request(key, options, callback) {
      if (!options.ifAvailable) throw new Error('Unexpected blocking request');
      if (locks.has(key)) return callback(null);
      locks.add(key);
      try { return await callback({ name: key }); }
      finally { locks.delete(key); }
    } } },
  };
}
