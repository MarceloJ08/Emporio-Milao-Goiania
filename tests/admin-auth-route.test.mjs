import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const app = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
const init = app.slice(app.indexOf('async function initSupabase(){'), app.indexOf('/* Interação frontal'));
const finish = app.slice(app.indexOf('async function finishLogin()'), app.indexOf('const requestReset'));

test('preserva a rota ADM do carregamento inicial até concluir o login', async () => {
  const opened = [];
  const location = new URL('https://example.test/?admin=1');
  const ctx = {
    location, URLSearchParams, recoveryReturn: false, isAdmin: false,
    history: {replaceState() { throw Error('A rota foi descartada'); }},
    supa: {auth: {onAuthStateChange() {}}},
    mfaChallenge: {isOpen: () => false}, mfaEnrollmentUserId: null,
    signupConfirmation: {initial() {}}, refreshAuth: async () => {},
    document: {getElementById: () => ({classList: {remove() {}}})},
    window: {scrollTo() {}}, toast() {},
    openAdminPanel: async value => opened.push(value),
  };
  const actions = runInNewContext(init + finish + '\n({initSupabase, finishLogin})', ctx);
  await actions.initSupabase();
  assert.equal(location.search, '?admin=1');
  ctx.isAdmin = true;
  await actions.finishLogin();
  assert.deepEqual(opened, [true, true]);
});

test('a inicialização das promoções permite abrir e alternar as áreas do ADM', () => {
  const start = app.indexOf(' const promotionPanel=areaPanels.promotions;');
  const source = app.slice(app.lastIndexOf('\n', start - 2), app.indexOf(' let profileEditor;', start));
  const button = {
    dataset: {openAdminArea:'orders'},
    setAttribute(name, value) { this[name] = value; }
  };
  const input = {value:'', replaceChildren(){}, removeAttribute(){}};
  const list = {children:[]};
  const fields = {'form':{querySelector:()=>button},'#promoSearch':input,'#promoWine':input,
    '#promoPrice':input,'#promoPreview':{},'.promo-current':list,'#promoMatches':{}};
  const promotions = {querySelector:key=>fields[key],hidden:true};
  const orders = {hidden:true};
  const panel = {prepend(){},hidden:true};
  runInNewContext(source, {
    productRows:[], isWine:()=>true, storeDay:()=> '2026-11-30', searchKey:String,
    areaPanels:{promotions,orders,discounts:panel}, activeAdminArea:'',
    content:{querySelectorAll:()=>[button]}, areaNav:{querySelectorAll:()=>[button]},
    document:{createElement:()=>({})}
  });
  button.onclick();
  assert.equal(orders.hidden,false);
  assert.equal(button['aria-expanded'],'true');
  button.onclick();
  assert.equal(orders.hidden,true);
});
