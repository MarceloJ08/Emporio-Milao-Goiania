import test from 'node:test';
import assert from 'node:assert/strict';
import {giftProducts,openGiftExperience} from '../src/js/gift-experience.mjs';

const wine={active:true,id:'tinto',categoria_kit:'vinho',elegivel_kit:true,price:100,tipo_vinho:'tinto',name:'Tinto'};
const box={active:true,id:'caixa',categoria_kit:'embalagem',elegivel_kit:true,price:10,name:'Caixa'};
const catalog={products:[wine,box]};

test('aceita produtos publicados sem estoque e exclui vinho incompleto e embalagem desativada',()=>{
 const invalid={...wine,id:'sem-tipo',tipo_vinho:null};
 const split={products:[wine,box,invalid,{...box,id:'oculta',active:false}]};
 assert.deepEqual(giftProducts(split,'vinho'),[wine]);
 assert.deepEqual(giftProducts(split,'embalagem'),[box]);
});

test('reabre um kit da sacola com a lista de vinhos já inicializada',async()=>{
 const panel={
  style:{setProperty(){}},
  querySelector(selector){return selector==='h3'?{focus(){}}:null;},
  querySelectorAll(){return [];},
 };
 const client={supa:{from(){return {select(){return this;},eq(){return this;},
  order(){return {data:[]};},maybeSingle(){return {data:null};}};}}};
 await openGiftExperience({
  client,modal:()=>({dialog:{open:true},panel}),getData:async()=>catalog,
  action:()=>'',productImage:()=>'',
 },{quote:{ids:[wine.id,box.id],occasion:'natal'}});
 assert.match(panel.innerHTML,/<progress value="2"/);
 assert.match(panel.innerHTML,/data-gift-product="tinto" aria-pressed="true"/);
});
