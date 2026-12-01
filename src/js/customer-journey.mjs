export const whatsappError = 'Informe um WhatsApp brasileiro válido com DDD.';

export function normalizeWhatsApp(value, optional = false) {
  const input = String(value ?? '').trim();
  if (!input) return optional ? '' : null;
  if (!/^\+?[\d\s().-]+$/.test(input)) return null;
  const digits = input.replace(/\D/g, '');
  if (input.startsWith('+') && !/^55\d{10,11}$/.test(digits)) return null;
  const national = /^55\d{10,11}$/.test(digits) ? digits.slice(2) : digits;
  if (!/^[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(national)) return null;
  if (/^(\d)\1+$/.test(national.slice(2))) return null;
  return national;
}

export function validDeliveryAddress(value) {
  const address = String(value ?? '').trim();
  return address.length >= 8 && (address.match(/\p{L}/gu)?.length ?? 0) >= 3
    && !/^(?:teste|asdf|qwer|xyz|abc|rua|endereço)[\s\d.,/-]*$/iu.test(address)
    && /(?:\d|\p{L}+\s+\p{L}+)/u.test(address)
    && !/(\p{L})\1{5}/iu.test(address);
}

// Quantidades são expectativas de cada sacola. A maior preserva o item sem somar duas vezes.
export function mergeCartItems(account, guest) {
  const combined = new Map();
  for (const [id, count] of [...Object.entries(account ?? {}), ...Object.entries(guest ?? {})]) {
    if (Number.isInteger(count) && count >= 1 && count <= 99) {
      combined.set(id, Math.max(count, combined.get(id) ?? 0));
    }
  }
  return Object.fromEntries(combined);
}

const draftKey = owner => 'milao_checkout_' + owner;
export const checkoutFields = ['orderMethod', 'paymentMethod', 'orderNotes', 'customerPhone', 'deliveryAddress'];

export function readCheckoutDraft(storage, owner) {
  try {
    const value = owner && JSON.parse(storage.getItem(draftKey(owner)) ?? 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export function saveCheckoutDraft(storage, owner, values) {
  if (!owner) return;
  try { storage.setItem(draftKey(owner), JSON.stringify(values)); } catch {}
}

export function clearCheckoutDraft(storage, owner) {
  if (!owner) return;
  try { storage.removeItem(draftKey(owner)); } catch {}
}
