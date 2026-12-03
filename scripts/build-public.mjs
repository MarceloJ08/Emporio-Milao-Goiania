import {copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const output = join(root, 'public-build');
const publicFiles = [
  'index.html',
  'src/icons.svg',
  'src/css/brand-refresh.css',
  'src/css/catalog-experiences.css',
  'src/css/cellar-theme.css',
  'src/css/homepage-adjustments.css',
  'src/css/premium.css',
  'src/css/refinamentos.css',
  'src/css/styles.css',
  'src/entrada/assets/assinatura-milao.webp',
  'src/entrada/assets/doors-desktop.webp',
  'src/entrada/assets/doors-mobile.webp',
  'src/entrada/film.js',
  'src/entrada/geometry.js',
  'src/entrada/intro-boot.js',
  'src/entrada/intro.js',
  'src/entrada/materials.js',
  'src/entrada/signature-entrance.css',
  'src/entrada/vendor/gsap-3.13.0.min.js',
  'src/images/adega-madeira-escura.jpg',
  'src/images/coca-cola-original.png',
  'src/images/adega-madeira-iluminada.jpg',
  'src/images/barca-velha-2004.jpg',
  'src/images/emporio-milao-logo.svg',
  'src/images/emporio-milao-favicon.png',
  'src/images/emporio-milao-nova-suica.webp',
  'src/images/logo-emporio-milao.jpg',
  'src/images/milao-fachada-480.webp',
  'src/images/milao-fachada-800.webp',
  'src/images/milao-fachada-1280.webp',
  'src/images/milao-interior-640.webp',
  'src/images/milao-interior-800.webp',
  'src/images/milao-interior-1120.webp',
  'src/images/rolhas-de-vinho.jpg',
  'src/js/admin-catalog-profile.mjs',
  'src/js/admin-discount-pins.mjs',
  'src/js/app.js',
  'src/js/catalog-collections.mjs',
  'src/js/catalog-experiences.mjs',
  'src/js/catalog-profile.mjs',
  'src/js/catalog-shopping.mjs',
  'src/js/catalog-source.mjs',
  'src/js/checkout-operation.mjs',
  'src/js/customer-journey.mjs',
  'src/js/email-requests.mjs',
  'src/js/gift-experience.mjs',
  'src/js/mfa.mjs',
  'src/js/privacy-choice.mjs',
  'src/js/sale-operation.mjs',
  'src/js/sale-receipt.mjs',
  'src/js/sales-feedback.mjs',
  'src/js/signup-confirmation.mjs',
  'src/js/turnstile.mjs',
];

function publicFile(path) {
  const source = resolve(root, path);
  if (!lstatSync(source).isFile() || realpathSync(source) !== source) {
    throw new Error('Arquivo público inválido: ' + path);
  }
  return source;
}

// API code is bundled into the Worker, outside the static assets directory.
const apiEntries = readdirSync(join(root, 'api'));
if (apiEntries.length !== 1 || apiEntries[0] !== 'catalog.mjs') {
  throw new Error('O diretório api deve conter somente catalog.mjs.');
}
publicFile('api/catalog.mjs');

const adminProducts = 'src/js/admin-products.mjs';
if (lstatSync(join(root, adminProducts), {throwIfNoEntry: false})) publicFiles.push(adminProducts);
const catalog = 'src/images/catalogo';
const catalogPath = join(root, catalog);
if (realpathSync(catalogPath) !== catalogPath) throw new Error('Diretório de imagens inválido.');
for (const entry of readdirSync(catalogPath)) {
  if (/^[a-z0-9][a-z0-9-]*\.webp$/.test(entry)) publicFiles.push(catalog + '/' + entry);
}

const categoryImages = 'src/images/categorias';
const categoryImagesPath = join(root, categoryImages);
if (realpathSync(categoryImagesPath) !== categoryImagesPath) throw new Error('Diretório de fotos das categorias inválido.');
for (const entry of readdirSync(categoryImagesPath)) {
  if (/^\d+\.jpg$/.test(entry)) publicFiles.push(categoryImages + '/' + entry);
}

const categoryProducts = 'src/images/produtos-categorias';
const categoryProductsPath = join(root, categoryProducts);
if (realpathSync(categoryProductsPath) !== categoryProductsPath) throw new Error('Diretório de embalagens das categorias inválido.');
for (const entry of readdirSync(categoryProductsPath)) {
  if (/^[a-z0-9-]+\.jpg$/.test(entry)) publicFiles.push(categoryProducts + '/' + entry);
}

const outputEntry = lstatSync(output, {throwIfNoEntry: false});
if (outputEntry) {
  if (!outputEntry.isDirectory() || realpathSync(output) !== output) {
    throw new Error('Diretório de saída inválido.');
  }
  rmSync(output, {recursive: true});
}

for (const path of publicFiles) {
  const source = publicFile(path);
  const destination = join(output, path);
  mkdirSync(dirname(destination), {recursive: true});
  copyFileSync(source, destination);
}
copyFileSync(publicFile('cloudflare/_headers'), join(output, '_headers'));
console.log('Pacote público: ' + publicFiles.length + ' arquivos estáticos.');
