import { catalogWineType, matchWineCollection } from './catalog-collections.mjs';
import { BUDGET, FOOD, wineInBudget } from './catalog-profile.mjs';

export const wineShortcuts = [
  ['ate150', BUDGET.ate150.label],
  ['presente', 'Para presentear'],
  ['carne', 'Para acompanhar carnes'],
];

function searchWords(value) {
  return (Array.isArray(value) ? value.join(' ') : String(value ?? ''))
    .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function oneEditAway(term, word) {
  if (term.length < 4 || Math.abs(term.length - word.length) > 1) return false;
  const mismatch = [...term].findIndex((letter, index) => letter !== word[index]);
  if (mismatch < 0) return word.length === term.length + 1;
  const a = term.slice(mismatch);
  const b = word.slice(mismatch);
  if (term.length > word.length) return a.slice(1) === b;
  if (word.length > term.length) return a === b.slice(1);
  return a.slice(1) === b.slice(1) ||
    (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

export function matchesCatalogSearch(product, query) {
  const terms = searchWords(query);
  if (!terms.length) return true;
  const fields = [product.name, product.category, product.country, product.produtor,
    product.regiao_vinho, product.uvas, product.safra, product.descricao_curta, product.description];
  const words = new Set(fields.flatMap(searchWords));
  return terms.every(term => [...words].some(word =>
    word.startsWith(term) || oneEditAway(term, word)));
}

export function matchesWineShortcut(product, shortcut) {
  if (!shortcut) return true;
  if (!catalogWineType(product)) return false;
  if (shortcut === 'ate150') return wineInBudget(product.price, {budget: shortcut});
  if (shortcut === 'presente') return Boolean(product.ocasioes?.includes('presente') ||
    matchWineCollection(product, 'premium'));
  return shortcut === 'carne' && winePairings(product).includes('carne');
}

export function winePairings(product) {
  const pairings = (product.harmoniza_com ?? []).filter(key => Object.hasOwn(FOOD, key));
  if (pairings.length) return pairings;
  const type = catalogWineType(product);
  if (type !== 'tinto' || ['suave', 'doce'].includes(product.estilo)) return [];
  const knownBody = product.estilo === 'seco' &&
    ['medio', 'encorpado'].includes(product.corpo) && ['media', 'alta'].includes(product.taninos);
  const grapes = searchWords(product.uvas ?? []);
  const suitableGrapes = ['malbec', 'cabernet', 'syrah', 'shiraz', 'touriga', 'tannat'];
  if (knownBody || (!product.corpo && suitableGrapes.some(grape => grapes.includes(grape)))) return ['carne'];
  return [];
}

export function wineRegion(product) {
  if (product.regiao_vinho) return product.regiao_vinho;
  const [region, grapeDescription] = (product.description ?? '').split('|').map(value => value.trim());
  if (!region || region.length > 100 || !grapeDescription || !product.uvas?.length) return '';
  const grapeWords = searchWords(grapeDescription).join(' ');
  return product.uvas.some(grape => {
    const grapeName = searchWords(grape).join(' ');
    return grapeName && grapeWords.includes(grapeName);
  }) ? region : '';
}

export function wineVolume(product) {
  const match = [product.name, product.description, product.descricao_longa]
    .map(value => String(value ?? '').match(/\b(\d+(?:[.,]\d+)?)\s*(ml|l(?:itros?)?)\b/i))
    .find(Boolean);
  if (!match) return '';
  return match[1].replace('.', ',') + ' ' + (match[2].toLowerCase() === 'ml' ? 'ml' : 'L');
}

export function wineVintage(product) {
  const vintage = String(product.safra ?? '').trim();
  const photoMayDiffer = /safra da foto pode variar/i.test(product.image_alt ?? '');
  return {
    vintage,
    photoMayDiffer,
    highlighted: matchWineCollection(product, 'premium') || photoMayDiffer,
  };
}
