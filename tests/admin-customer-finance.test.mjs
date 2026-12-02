import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { loadAdminProducts, matchesAdminProduct } from '../src/js/admin-products.mjs';

const app = readFileSync(new URL('../src/js/app.js',import.meta.url),'utf8');

test('catálogo percorre além de mil produtos mesmo com páginas menores que o pedido',async()=>{
  const rows=Array.from({length:1005},(_,index)=>({
    id:'p'+String(index).padStart(4,'0'),name:'Rótulo '+index,
    price:100,category:'Vinhos',country:'Brasil',active:true,
  }));
  let pages=0;
  const client={from(table){
    assert.equal(table,'products');
    let cursor='';
    const query={select(){return this},order(key){assert.equal(key,'id');return this},limit(){return this},
      gt(key,value){assert.equal(key,'id');cursor=value;return this},
      then(resolve){pages++;resolve({data:rows.filter(row=>row.id>cursor).slice(0,113)});}};
    return query;
  }};
  const result=await loadAdminProducts(client,'id,name');
  assert.ok(pages>9);
  assert.equal(result.data.length,1005);
  const last=result.data.find(row=>row.id==='p1004');
  assert.ok(matchesAdminProduct(last,{search:'rotulo 1004',category:'Vinhos',country:'Brasil',publication:'true',promotion:'false'},p=>p.price));
  assert.ok(matchesAdminProduct(last,{search:'p1004'},p=>p.price));
  assert.ok(!matchesAdminProduct(last,{search:'p1004',publication:'false'},p=>p.price));
  assert.ok(matchesAdminProduct(last,{promotion:'true'},()=>80));
  assert.ok(matchesAdminProduct({...last,compare_at_price:120},{promotion:'true'},p=>p.price));
  assert.ok(!matchesAdminProduct(last,{promotion:'true'},p=>p.price));
});

test('pagamentos independentes, leitura restrita ao comprador e descarte de resposta antiga',async()=>{
  const start=app.indexOf('let customerOrdersRequest = 0');
  const end=app.indexOf('function refreshAuth()',start);
  assert.ok(start>=0 && end>start);
  const box={innerHTML:'',querySelector:()=>null};
  const reads=[];
  const pending=[];
  const ctx={currentUser:{id:'buyer-a'},document:{getElementById:()=>box},brl:String,escapeHtml:String,supa:{from(table){
    assert.equal(table,'orders');
    const query={select(fields){assert.ok(fields.includes('payment_status'));return this},eq(column,id){assert.equal(column,'user_id');reads.push(id);return this},
      order(){return this},limit(){return new Promise(resolve=>pending.push(resolve))}};
    return query;
  }}};
  const refresh=runInNewContext(app.slice(start,end)+'\nrefreshCustomerOrders',ctx);
  const row={id:'fixture-test',status:'cancelled',total_amount:90,created_at:'2026-12-01T00:00:00Z',order_items:[]};
  const stale=refresh('buyer-a');
  const newer=refresh('buyer-a');
  pending[1]({data:['pending','paid','failed','refunded'].map(payment_status=>({...row,payment_status}))});
  await newer;
  for(const label of ['Cancelado','Aguardando pagamento','Pagamento confirmado','Pagamento não realizado','Pagamento estornado']){
    assert.ok(box.innerHTML.includes(label));
  }
  ctx.currentUser={id:'buyer-b'};
  pending[0]({data:[{...row,id:'discard-me',payment_status:'paid'}]});
  await stale;
  assert.ok(!box.innerHTML.includes('discard-'));
  assert.deepEqual(reads,['buyer-a','buyer-a']);
});

test('gráfico mantém as quatro classes, com um lançamento por pedido da amostra',()=>{
  const start=app.indexOf('function updateOrderStatusChart(');
  const end=app.indexOf('function applyAdminOrderFilter(',start);
  assert.ok(start>=0&&end>start);
  const donut={style:{}};
  const chart={innerHTML:'',querySelector:()=>donut};
  const render=runInNewContext(app.slice(start,end)+'\nupdateOrderStatusChart',{});
  render(chart,[
    {status:'completed',payment_status:'paid'},
    {status:'confirmed',payment_status:'pending'},
    {status:'received',payment_status:'pending'},
    {status:'cancelled',payment_status:'paid'},
    {status:'received',payment_status:'failed'},
    {status:'completed',payment_status:'refunded'},
  ]);
  assert.deepEqual(Array.from(chart.innerHTML.matchAll(/<li>.*?<b>(\d+)<\/b><\/li>/g),match=>Number(match[1])),[1,1,1,3]);
  assert.match(chart.innerHTML,/Até 250 pedidos recentes/);
  assert.match(donut.style.background,/conic-gradient/);
});

