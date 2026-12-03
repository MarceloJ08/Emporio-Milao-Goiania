import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendWines,wineReason,wineOverview,parseWineBudget,generateWineCopy,suggestWineFacts,hasOffensiveText} from '../src/js/catalog-profile.mjs';

const red={active:true,id:'red',name:'Tinto de teste',tipo_vinho:'tinto',corpo:'encorpado',estilo:'seco',aromas:['ameixa'],ocasioes:['churrasco'],harmoniza_com:['carne'],price:129};
const white={active:true,id:'white',name:'Branco de teste',tipo_vinho:'branco',corpo:'leve',estilo:'seco',aromas:['cítrico'],ocasioes:['jantar_a_dois'],harmoniza_com:['peixe'],price:90};
const sparkling={active:true,id:'sparkling',name:'Espumante de teste',tipo_vinho:'espumante',corpo:'medio',estilo:'espumante',aromas:['maçã'],ocasioes:['comemoracao'],harmoniza_com:['queijo'],price:250};
const products=[red,white,sparkling,{...red,id:'out',active:false,price:50},{...red,id:'incomplete',corpo:null,price:40}];

test('recomenda por perfil, exclui produtos desativados e não usa fichas incompletas',()=>{
 for(const [answers,id] of [
  [{occasion:'churrasco',food:'carne',budget:'ate150',taste:'encorpado'},'red'],
  [{occasion:'jantar_a_dois',food:'peixe',budget:'ate150',taste:'leve'},'white'],
  [{occasion:'comemoracao',food:'queijo',budget:'150a400',taste:'surpresa'},'sparkling'],
 ]){
  const {results}=recommendWines(products,answers);
  assert.equal(results[0].product.id,id);
  assert.ok(results.every(({product})=>!['out','incomplete'].includes(product.id)));
  assert.ok(wineReason(results[0],answers).includes('aromas de '+results[0].product.aromas[0]));
 }
 assert.deepEqual(recommendWines(products.map(product=>({...product,active:false})),{budget:'qualquer'}).results,[]);
});

test('respeita faixa e teto exato, inclusive diferença de um centavo',()=>{
 const picks=[{...red,price:150.01},white,sparkling];
 const answers={budget:'ate150',occasion:'churrasco',food:'carne',taste:'encorpado'};
 assert.deepEqual(recommendWines(picks,answers).results,[]);
 assert.deepEqual(recommendWines(picks,{...answers,budget:'personalizado',budgetMax:150}).results,[]);
 assert.deepEqual(recommendWines(picks,{...answers,budget:'personalizado',budgetMax:150.01}).results.map(hit=>hit.product.id),['red']);
 assert.deepEqual(recommendWines([red,sparkling],{...answers,budget:'150a400',food:'nenhuma',taste:'surpresa'}).results.map(hit=>hit.product.id),['sparkling']);
 assert.equal(parseWineBudget('180,50'),180.5);
 assert.equal(parseWineBudget('1.200,50'),1200.5);
 assert.equal(parseWineBudget('180.50'),180.5);
 assert.equal(parseWineBudget('0'),null);
 assert.equal(parseWineBudget('1e3'),null);
});

test('texto usa os campos preenchidos e a prévia recusa termos bloqueados',()=>{
 const description=generateWineCopy({...red,uvas:['Malbec']});
 assert.ok(description.descricao_curta.length<=140);
 assert.match(description.descricao_longa,/Malbec/);
 assert.doesNotMatch(description.descricao_longa,/2019|medalha|\d{2} °C/);
 assert.deepEqual(suggestWineFacts({description:'Vinho seco e corpo leve.'}),{corpo:'leve',estilo:'seco'});
 assert.deepEqual(suggestWineFacts({description:'Toque leve de baunilha.'}),{});
 assert.equal(hasOffensiveText('Pô, que presente!'),false);
 assert.equal(hasOffensiveText('que porra'),true);
});

test('mostra o texto cadastrado de cada rótulo e mantém a harmonização ligada à escolha',()=>{
 const tinto={...red,descricao_curta:'Frutado com notas de ameixa e final macio.'};
 const branco={...white,descricao_curta:'Mendoza | Chardonnay',descricao_longa:'Branco fresco com notas cítricas.'};
 assert.equal(wineOverview(tinto),'Frutado com notas de ameixa e final macio.');
 assert.equal(wineOverview(branco),'Branco fresco com notas cítricas.');
 assert.equal(wineOverview(red),'');
 const answers={occasion:'churrasco',food:'carne',budget:'ate150',taste:'encorpado'};
 const {results}=recommendWines([tinto,branco],answers);
 assert.match(wineReason(results[0],answers),/harmoniza com carne/);
 assert.deepEqual(results.map(hit=>hit.product.id),['red']);
});

test('distingue molhos e só usa regras gerais com dados da ficha',()=>{
 const tomatoWine={...red,acidez:'alta',harmoniza_com:['massa']};
 const creamWine={...white,acidez:'media',harmoniza_com:['massa']};
 const choices=[tomatoWine,creamWine];
 const answers={occasion:'jantar_a_dois',budget:'ate150',taste:'surpresa'};
 const tomato=recommendWines(choices,{...answers,food:'massa_tomate'}).results;
 const creamy=recommendWines(choices,{...answers,food:'massa_cremosa'}).results;
 assert.deepEqual(tomato.map(hit=>hit.product.id),['red']);
 assert.deepEqual(creamy.map(hit=>hit.product.id),['white']);
 assert.match(wineReason(tomato[0],{...answers,food:'massa_tomate'}),/acidez alta.*molho de tomate/);
 assert.deepEqual(recommendWines([{...tomatoWine,acidez:null}],{...answers,food:'massa_tomate'}).results,[]);
 assert.deepEqual(recommendWines(choices,{...answers,food:'massa_tomate',taste:'leve'}).results,[]);
 assert.deepEqual(recommendWines([{...red,harmoniza_com:['peixe'],taninos:'alta'}],{...answers,food:'peixe'}).results,[]);
});

test('usa os fatos do catálogo quando a ficha de degustação está incompleta',()=>{
 const malbec={active:true,category:'Vinhos Tintos',id:'malbec',name:'Malbec Mendoza',tipo_vinho:'tinto',uvas:['Malbec'],descricao_curta:'Vinho tinto · Mendoza.',price:115};
 const sauvignon={active:true,category:'Vinhos Brancos',id:'sauvignon',name:'Sauvignon Blanc',tipo_vinho:'branco',uvas:['Sauvignon Blanc'],descricao_curta:'Vinho branco · Chile.',price:105};
 const answers={budget:'ate150',occasion:'churrasco',food:'carne',taste:'encorpado'};
 const [match]=recommendWines([malbec,sauvignon],answers).results;
 assert.equal(match.product.id,'malbec');
 assert.match(wineReason(match,answers),/sugestão estimada/);
 assert.equal(match.product.corpo,undefined);
 assert.deepEqual(recommendWines([malbec,sauvignon],{...answers,taste:'leve',food:'peixe'}).results.map(hit=>hit.product.id),['sauvignon']);
 assert.deepEqual(recommendWines([malbec],{...answers,budget:'personalizado',budgetMax:114.99}).results,[]);
 assert.deepEqual(recommendWines([malbec,{...red,price:148}],answers).results.map(hit=>hit.product.id),['red','malbec']);
});
test('separa explicitamente a preferência sem álcool',()=>{
 const zero={active:true,category:'Espumantes sem álcool',id:'zero',name:'Espumante sem álcool',tipo_vinho:'espumante',descricao_curta:'Espumante branco sem álcool.',price:79};
 const answers={budget:'ate150',occasion:'comemoracao',food:'nenhuma',taste:'sem_alcool'};
 assert.deepEqual(recommendWines([red,zero],answers).results.map(hit=>hit.product.id),['zero']);
 assert.deepEqual(recommendWines([red,zero],{...answers,taste:'surpresa'}).results.map(hit=>hit.product.id),['red']);
});
