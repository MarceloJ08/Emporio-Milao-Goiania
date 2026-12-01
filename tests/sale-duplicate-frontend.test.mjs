import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { hasPendingSaleOperation, registerSaleOperation } from '../src/js/sale-operation.mjs';
import { browserStorage } from './sale-browser-fixture.mjs';

const app = readFileSync(new URL('../src/js/app.js', import.meta.url), 'utf8');
const start = app.indexOf(" document.getElementById('assistedSaleForm').onsubmit=");
const end = app.indexOf('\n const commands', start);
const orderId = '11111111-1111-4111-8111-111111111111';
assert.ok(start >= 0 && end > start);

function terminal(rpc, confirm = () => false, browser = browserStorage(), sellerId = 'vendedor') {
  const button = { disabled: false };
  const form = { inert: false, isConnected: true, querySelector: () => button };
  const printButton = { disabled: true, focus() {} };
  const input = { value: 'Fictício' };
  const messages = [], payloads = [];
  let refreshes = 0, resets = 0, historyFocused = 0;
  const context = {
    document: { getElementById: id => id === 'assistedSaleForm' ? form :
      id === 'saleHistory' ? {focus(){historyFocused++}} : input },
    window: { confirm }, assistantNames: [input.value], assistant: input,
    receiptSellerId: sellerId, currentUser: {id: sellerId}, pin: {value: '12345678'},
    registerSaleOperation: (...args) => registerSaleOperation(...args, browser),
    checkoutSection: { hidden: false }, lines: [{id:'produto-ficticio', quantity:2}],
    totals: () => ({ cents: 200, subtotal: 3000, amount: 2, percent: 0, needsPin: false }),
    printButton, receiptOrderId: null,
    toast: message => messages.push(message),
    loadMySales: async () => { refreshes++; },
    resetSale: () => { resets++; },
    supa: { rpc: async (name,payload) => {
      assert.equal(name,'create_assisted_sale_for_assistant');
      payloads.push(payload);
      return rpc(payload);
    } }
  };
  runInNewContext(app.slice(start,end), context);
  return { context, messages, payloads, button, form, input, browser,
    submit: () => form.onsubmit({ preventDefault(){}, currentTarget: form }),
    counts: () => ({refreshes,resets,historyFocused}) };
}

test('cliques concorrentes na mesma instância disparam uma única RPC', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const t = terminal(() => pending);
  const first = t.submit();
  assert.equal(t.button.disabled,true);
  await Promise.all([t.submit(), t.submit()]);
  release({data:orderId});
  await first;
  assert.equal(t.payloads.length,1);
  assert.equal(t.counts().resets,1);
  assert.equal(t.context.receiptOrderId,orderId);
});

test('perda da resposta após gravação simulada preserva o formulário e recusar o reenvio abre o histórico', async () => {
  let committed = 0, confirmations = 0;
  const t = terminal(async () => { committed++; throw new TypeError('Failed to fetch'); }, () => { confirmations++; return false; });
  await t.submit();
  assert.equal(committed,1);
  assert.equal(confirmations,0);
  assert.equal(t.counts().resets,0);
  assert.equal(t.input.value,'Fictício');
  assert.equal(t.payloads[0].p_order_discount,2);
  assert.equal(t.context.lines[0].quantity,2);
  assert.match(t.messages[0],/não foi possível confirmar/);
  await t.submit();
  assert.equal(committed,1);
  assert.equal(confirmations,1);
  assert.deepEqual(t.counts(),{refreshes:1,resets:0,historyFocused:1});
});

test('nova tentativa após resposta incerta exige confirmação explícita e segue manual', async () => {
  let count = 0;
  const t = terminal(async () => ++count === 1 ? {error:{message:'offline'},status:0} : {data:orderId}, () => true);
  await t.submit();
  assert.equal(count,1);
  await t.submit();
  assert.equal(count,2);
  assert.equal(t.payloads[0].p_operation_id,t.payloads[1].p_operation_id);
  assert.equal(t.counts().resets,1);
});

test('resposta estruturada de rejeição ou resposta sem UUID não confirma venda nem habilita cupom', async () => {
  for (const [result, uncertain, pattern] of [
    [{data:{code:'DISCOUNT_PIN_INVALID'}},false,/autorizar o desconto/],
    [{error:{code:'DISCOUNT_PIN_LOCKED'},status:429},false,/temporariamente bloqueado/],
    [{data:{ok:true},status:200},true,/não foi possível confirmar/i],
  ]) {
    const t=terminal(async()=>result);
    await t.submit();
    assert.equal(hasPendingSaleOperation('vendedor',t.browser),uncertain);
    assert.equal(t.counts().resets,0);
    assert.equal(t.context.printButton.disabled,true);
    assert.match(t.messages[0],pattern);
  }
});

test('recarga mantém somente chave e hash, permite retomar manualmente e cria chave nova após confirmação', async () => {
  const browser=browserStorage();
  const before=terminal(async()=>({status:0}),()=>false,browser);
  before.context.totals=()=>({cents:400,subtotal:10000,amount:4,percent:0,needsPin:true});
  await before.submit();
  const stored=JSON.parse([...browser.values.values()][0]);
  assert.deepEqual(Object.keys(stored).sort(),['fingerprint','id']);
  assert.match(stored.fingerprint,/^[a-f0-9]{64}$/);
  assert.equal(stored.id,before.payloads[0].p_operation_id);
  const after=terminal(async()=>({data:orderId}),()=>true,browser);
  after.context.totals=before.context.totals;
  after.context.pin.value='87654321';
  assert.equal(after.payloads.length,0);
  await after.submit();
  assert.equal(after.payloads[0].p_operation_id,stored.id);
  assert.equal(browser.values.size,0);
  await after.submit();
  assert.notEqual(after.payloads[1].p_operation_id,stored.id);
});

test('alterar dados da venda pendente bloqueia o envio e outro vendedor fica isolado', async () => {
  const browser=browserStorage();
  const before=terminal(async()=>({status:0}),()=>false,browser);
  await before.submit();
  const after=terminal(async()=>({data:orderId}),()=>true,browser);
  after.context.lines[0].quantity=3;
  await after.submit();
  assert.equal(after.payloads.length,0);
  assert.match(after.messages[0],/recupere os dados originais/);
  assert.equal(after.counts().refreshes,1);
  const other=terminal(async()=>({data:orderId}),()=>false,browser,'outro-vendedor');
  await other.submit();
  assert.notEqual(other.payloads[0].p_operation_id,before.payloads[0].p_operation_id);
  assert.equal(browser.values.size,1);
});

test('abas simultâneas não iniciam duas operações para o mesmo vendedor', async () => {
  const browser=browserStorage();
  let release, entered;
  const sent=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  const first=terminal(()=>{entered();return pending;},()=>false,browser);
  const second=terminal(async()=>({data:orderId}),()=>false,browser);
  const running=first.submit();
  await sent;
  await second.submit();
  assert.equal(second.payloads.length,0);
  assert.match(second.messages[0],/em andamento/);
  release({data:orderId});
  await running;
});

test('navegador sem armazenamento funcional não inicia a venda', async () => {
  const browser=browserStorage();
  browser.localStorage.setItem=()=>{throw new Error('storage disabled');};
  const t=terminal(async()=>({data:orderId}),()=>false,browser);
  await t.submit();
  assert.equal(t.payloads.length,0);
  assert.match(t.messages[0],/Não foi possível proteger/);
});
