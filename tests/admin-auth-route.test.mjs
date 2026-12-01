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


test('o acesso a vendas pelo perfil usa a sessão da aba e mantém a guarda da RPC', async () => {
  const handler = app.match(/^salesOpenButton\.onclick=.*;$/m)?.[0];
  assert.ok(handler);
  let calls = 0;
  const button = {};
  runInNewContext(handler, {
    salesOpenButton: button,
    openSalesPanel: async () => { calls++; },
    window: {open() { throw Error('Abriu outra aba sem a sessão do perfil'); }},
    dedicatedSalesSession: false
  });
  await button.onclick();
  assert.equal(calls, 1);

  const open = app.slice(app.indexOf('let salesPanelOpening;'),
    app.indexOf('async function renderSalesWorkspace('));
  const checked = [];
  const outcome = runInNewContext(open + '\nopenSalesPanel();', {
    recoveryOpen: false, currentUser:{id:'fixture'}, document:{body:{classList:{contains:()=>false}}}, refreshAuth: async () => ({user: {id:'fixture'}}),
    mfaChallenge: {isOpen: () => false}, mfaEnrollmentUserId: null,
    supa: {rpc(name) { checked.push(name); return {data:false}; }},
    toast() {}
  });
  await outcome;
  assert.deepEqual(checked, ['is_sales_staff']);
});


test('vendas preserva a sessão da origem e reaproveita o login existente no acesso direto', () => {
  const start = app.indexOf('function useDedicatedSalesSession(){');
  assert.notEqual(start, -1);
  const source = app.slice(start, app.indexOf('if (recoveryReturn) history.replaceState', start));
  const dedicated = ({state = null, profile = false, sales = false, recoveryReturn = false} = {}) =>
    runInNewContext(source + '\ndedicatedSalesSession', {
      recoveryReturn, location: {search:'?vendas=1'}, URLSearchParams, URL, history:{state},
      authProject:['https://fixture.supabase.co'],
      localStorage:{getItem:key=>profile && key==='sb-fixture-auth-token' ? 'fixture' : null},
      sessionStorage:{getItem:key=>sales && ['emporio_sales_tab','emporio-sales-fixture'].includes(key) ? 'fixture' : null}
    });
  assert.equal(dedicated(), true);
  assert.equal(dedicated({profile:true}), false);
  assert.equal(dedicated({profile:true,sales:true}), true);
  assert.equal(dedicated({state:{salesFromAccount:true},sales:true}), false);
  assert.equal(dedicated({recoveryReturn:true}), false);
  assert.match(app, /pushState\(\{sales:true,salesFromAccount:!dedicatedSalesSession\}/);
});
