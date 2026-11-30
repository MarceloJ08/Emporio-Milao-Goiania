import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const app=readFileSync(new URL('../src/js/app.js',import.meta.url),'utf8');
const code=app.slice(app.indexOf("document.getElementById('continueCheckout').onclick"),
  app.indexOf("document.getElementById('catalogCountry').addEventListener"));

function checkout({user=null,method='pickup',kits=[],items={wine:2}}={}){
  const fields=new Map();
  const field=id=>{
    if(!fields.has(id))fields.set(id,{value:'',focus(){this.focused=true;}});
    return fields.get(id);
  };
  field('guestOrderName').value='Pessoa de Teste';
  field('customerPhone').value='62900001111';
  const popup={close(){this.closed=true;}};
  const calls=[];
  const context={
    document:{getElementById:field},window:{open:()=>popup,location:{}},
    currentUser:user,currentProfile:user?{full_name:'Pessoa Cadastrada'}:null,
    cart:items,giftKits:kits,products:[{id:'wine',name:'Vinho Teste',price:40}],
    orderMethod:{value:method},pickupInstructions:'Retirada combinada com a loja',validOrderItemQuantity:n=>Number.isInteger(n)&&n>=1&&n<=99,orderAddress:{value:'Rua de Teste, 20'},
    paymentMethod:{value:'pix'},paymentLabels:{pix:'Pix'},GIFT_OCCASION:{outra:'Presente'},
    loadProducts:async()=>true,showCartStep:step=>calls.push(['step',step]),
    waLink:msg=>'https://wa.me/556236367239?text='+encodeURIComponent(msg),brl:String,
    saveCart:()=>calls.push(['save']),closeCart:()=>calls.push(['close']),toast:()=>{},
    supa:{
      from:()=>({update:()=>({eq:async()=>calls.push(['profile'])})}),
      rpc:async(name,body)=>{calls.push([name,body]);return {data:'stored-order'};}
    }
  };
  runInNewContext(code,context);
  return {field,popup,calls};
}

test('visitor opens WhatsApp with a pickup order and never writes to the database',async()=>{
  const {field,popup,calls}=checkout();
  field('continueCheckout').onclick();
  assert.deepEqual(calls,[['step',2]]);
  await field('checkout').onclick();
  const text=new URL(popup.location).searchParams.get('text');
  assert.match(text,/Pessoa de Teste/);
  assert.match(text,/Retirada combinada com a loja/);
  assert.match(text,/2x Vinho Teste/);
  assert.doesNotMatch(text,/Pedido: undefined/);
  assert.deepEqual(calls,[['step',2]]);
});

test('visitor can send a gift kit without opening an account',async()=>{
  const {field,popup,calls}=checkout({items:{},kits:[{quote:{occasion:'outra',method:'pickup',
    store_name:'Nova Suíça',price:110,items:[{name:'Embalagem'}],style:'classico'}}]});
  await field('checkout').onclick();
  assert.match(new URL(popup.location).searchParams.get('text'),/Kit Presente/);
  assert.deepEqual(calls,[]);
});

test('signed-in customer keeps the existing order history workflow',async()=>{
  const {field,popup,calls}=checkout({user:{id:'registered'},method:'delivery'});
  await field('checkout').onclick();
  assert.equal(calls[1][0],'create_order');
  assert.equal(calls[1][1].p_delivery_address,'Rua de Teste, 20');
  assert.match(new URL(popup.location).searchParams.get('text'),/Pedido: stored-order/);
});

test('favorites prompt visitors to log in and store selections by account',()=>{
  const start=app.indexOf("document.addEventListener('click',event=>{",app.indexOf('function renderFavorites'));
  const end=app.indexOf("window.addEventListener('storage'",start);
  assert.ok(start>=0&&end>start);
  let click, prompts=0;
  const writes=[];
  const context={
    document:{
      addEventListener:(type,callback)=>{click=callback;},
      getElementById:()=>({click:()=>prompts++})
    },
    currentUser:null,favoriteIds:new Set(),
    favoriteStorageKey:id=>'favorites_'+id,
    localStorage:{setItem:(...args)=>writes.push(args)},
    syncFavoriteButtons:()=>{},renderFavorites:()=>{},toast:()=>{},
  };
  runInNewContext(app.slice(start,end),context);
  const button={dataset:{favorite:'wine'},closest:()=>null};
  const event={target:{closest:()=>button}};
  click(event);
  assert.equal(prompts,1);
  assert.deepEqual(writes,[]);
  context.currentUser={id:'customer-a'};
  click(event);
  assert.deepEqual(writes,[['favorites_customer-a','["wine"]']]);
});
