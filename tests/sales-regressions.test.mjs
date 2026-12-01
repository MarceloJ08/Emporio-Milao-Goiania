import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { salesOrderStatus, salesPaymentStatus } from '../src/js/sales-feedback.mjs';
import { registerSaleOperation } from '../src/js/sale-operation.mjs';
import { browserStorage } from './sale-browser-fixture.mjs';
import { printSaleReceipt } from '../src/js/sale-receipt.mjs';

const app=readFileSync(new URL('../src/js/app.js',import.meta.url),'utf8');
const order={id:'843e6812-ficticio',status:'cancelled',payment_status:'pending',total_amount:66.4,subtotal_amount:69.9,discount_amount:3.5,created_at:'2026-12-01T12:00:00Z',customer_name:'Teste',order_items:[]};
const fixture = query => ({from:table=>{assert.equal(table,'orders');return {select(fields){assert.match(fields,/(^|,)status,payment_status/);return this},eq(k,v){assert.ok(['id','seller_user_id','seller_name'].includes(k)); assert.ok(v);return this},order(){return this},limit(){return query()},single(){return query()}}}});

test('histórico separa estados, preserva total e ignora resposta antiga',async()=>{
 const el={isConnected:true};
 const pending=[];
 const ctx={document:{getElementById:id=>id==='mySalesList'?el:{value:'Assistente teste'}},assistantNames:['Assistente teste'],currentUser:{id:'vendedor'},supa:fixture(()=>new Promise(resolve=>pending.push(resolve))),salesOrderStatus,salesPaymentStatus,escapeHtml:String,brl:n=>n.toFixed(2)};
 runInNewContext(app.slice(app.indexOf('let salesHistoryRequest'),app.indexOf('function isAdminDashboardOpen')),ctx);
 const first=ctx.loadMySales(),second=ctx.loadMySales();
 pending[1]({data:[order]});await second;
 pending[0]({data:[{...order,status:'received'}]});await first;
 assert.match(el.innerHTML,/Pedido: <strong>CANCELADO/);
 assert.match(el.innerHTML,/Pagamento: Pendente/);
 assert.match(el.innerHTML,/66\.40/);
 assert.match(el.innerHTML,/Imprimir cupom/);
 assert.match(app,/saleHistory'\)\.focus\(\);\s*void loadMySales\(\)/);
});

test('cupom consulta novamente e mantém valores, identificação não fiscal e cancelamento',async()=>{
 const originalDocument=globalThis.document,originalWindow=globalThis.window;
 const receipts=[];
 globalThis.document={createElement:tag=>({tag,children:[],isConnected:true,append(...e){this.children.push(...e)},querySelector(){return {decode:async()=>{}}}}),getElementById:()=>null,body:{append:r=>receipts.push(r)}};
 globalThis.window={addEventListener(){},print(){}};
 try{
  let status='received';
  const client=fixture(()=>({data:{...order,status}}));
  await printSaleReceipt(client,'vendedor',order.id,()=>true);
  status='cancelled';
  await printSaleReceipt(client,'vendedor',order.id,()=>true);
  const texts=node=>[node.textContent,...node.children.flatMap(texts)].filter(Boolean);
  const values=i=>texts(receipts[i]);
  assert.ok(!values(0).includes('PEDIDO CANCELADO'));
  assert.ok(values(1).includes('PEDIDO CANCELADO'));
  for(const value of [/Subtotal\s+R\$\s*69,90/,/Descontos\s+R\$\s*3,50/,/Total\s+R\$\s*66,40/,/Cupom não fiscal/])assert.match(values(1).join('\n'),value);
 }finally{globalThis.document=originalDocument;globalThis.window=originalWindow;}
});

test('erros retornados e lançados dão orientação sem limpar ou reenviar',async()=>{
 const start=app.indexOf(" document.getElementById('assistedSaleForm').onsubmit=");
 const end=app.indexOf("\n const commands",start);
 assert.ok(start>=0&&end>start);
 for(const [failure,pattern] of [
  [{status:0,error:{message:'TypeError: Failed to fetch'}},/conexão falhou.*histórico/],
  [new TypeError('Failed to fetch'),/conexão falhou.*histórico/],
  [{status:400,error:{code:'22023',message:'detalhe interno'}},/Confira os dados da venda/],
  [{status:503,error:{message:'detalhe interno'}},/servidor não confirmou.*histórico/],
  [{data:null,status:200},/Não foi possível confirmar.*histórico/],
 ]){
  const button={disabled:false},form={inert:false,isConnected:true,querySelector:()=>button};
  const input={value:'Teste'};
  const lines=[{id:'produto',quantity:2}];
  const messages=[];
  let calls=0;
  const browser=browserStorage();
  const ctx={receiptSellerId:'vendedor',currentUser:{id:'vendedor'},registerSaleOperation:(...args)=>registerSaleOperation(...args,browser),window:{confirm:()=>false},document:{getElementById:id=>id==='assistedSaleForm'?form:input},checkoutSection:{hidden:false},assistantNames:['Teste'],assistant:input,totals:()=>({cents:100,subtotal:1000,amount:1,percent:0,needsPin:false}),lines,toast:m=>messages.push(m),supa:{rpc:async(_,payload)=>{calls++;assert.equal(payload.p_items[0].quantity,2);assert.equal(payload.p_order_discount,1);if(failure instanceof Error)throw failure;return failure;}}};
  runInNewContext(app.slice(start,end),ctx);
  await form.onsubmit({preventDefault(){},currentTarget:form});
  assert.equal(calls,1);
  assert.deepEqual(lines,[{id:'produto',quantity:2}]);
  assert.equal(input.value,'Teste');
  assert.equal(form.inert,false);
  assert.equal(button.disabled,false);
  assert.match(messages[0],pattern);
  assert.doesNotMatch(messages[0],/Failed to fetch|detalhe interno|Venda não registrada/);
 }
});
