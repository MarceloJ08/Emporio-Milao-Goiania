import { isAlcoholFreeWine } from './catalog-collections.mjs';

export const BODY = {leve:'Leve', medio:'Médio', encorpado:'Encorpado'};
export const STYLE = {seco:'Seco', suave:'Suave', doce:'Doce', espumante:'Espumante'};
export const TYPE = {tinto:'Tinto', branco:'Branco', rose:'Rosé', espumante:'Espumante', sobremesa:'Sobremesa', fortificado:'Fortificado'};
export const INTENSITY = {baixa:'Baixa', media:'Média', alta:'Alta'};
export const FOOD = {carne:'Carne', massa:'Massa', queijo:'Queijo', peixe:'Peixe', aves:'Aves', sobremesa:'Sobremesa', petisco:'Petisco'};
export const OCCASION = {jantar_a_dois:'Jantar a dois', churrasco:'Churrasco', presente:'Presente', negocios:'Reunião de negócios', comemoracao:'Comemoração', dia_a_dia:'Dia a dia'};
export const KIT_CATEGORY = {vinho:'Vinho', queijo:'Queijo', acessorio:'Acessório', petisco:'Petisco', doce:'Doce', embalagem:'Embalagem'};
export const GIFT_OCCASION = {natal:'Natal', namorados:'Dia dos Namorados', aniversario:'Aniversário', agradecimento:'Agradecimento', corporativo:'Corporativo', outra:'Outra ocasião'};
export const CARD_STYLE = {classico:'Clássico', romantico:'Romântico', corporativo:'Corporativo'};
export const BUDGET = {
  ate150:{label:'Até R$ 150', min:0, max:150},
  '150a400':{label:'R$ 150 a R$ 400', min:150, max:400},
  '400a1000':{label:'R$ 400 a R$ 1.000', min:400, max:1000},
  acima1000:{label:'Acima de R$ 1.000', min:1000, max:Infinity},
  qualquer:{label:'Tanto faz', min:0, max:Infinity},
};
export const TASTE = {leve:'Leve', encorpado:'Encorpado', seco:'Seco', suave:'Suave ou adocicado', surpresa:'Surpreenda-me', sem_alcool:'Sem álcool'};
export const SOMMELIER_FOOD = {
  carne:{label:'Carne vermelha ou churrasco', group:'carne'},
  massa_tomate:{label:'Massa com molho de tomate', group:'massa'},
  massa_cremosa:{label:'Massa com molho cremoso', group:'massa'},
  queijo:{label:'Queijos', group:'queijo'},
  peixe:{label:'Peixe ou frutos do mar', group:'peixe'},
  nenhuma:{label:'Só o vinho', group:'nenhuma'},
};
export const PROFILE_FIELDS = 'tipo_vinho,corpo,estilo,harmoniza_com,ocasioes,produto_combina_ids,destaque_motivo,elegivel_kit,categoria_kit,uvas,regiao_vinho,safra,produtor,acidez,taninos,teor_alcoolico,aromas,sabor_resumo,temperatura_servico,potencial_guarda,madeira,amadurecimento,vinificacao,fonte_ficha,perfil_cliente,descricao_curta,descricao_longa,descricao_revisada';

export const profileComplete = wine => Boolean(wine.tipo_vinho && wine.corpo && wine.estilo && wine.harmoniza_com?.length && wine.ocasioes?.length);
export const money = value => Number(value).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export const safeHtml = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const hasOffensiveText = value => /\b(puta|puto|merda|caralho|porra|vadia)\b/i.test(value);

export function wineInBudget(price, {budget, budgetMax}) {
  const range = BUDGET[budget] || BUDGET.qualquer;
  if(budget === 'personalizado')return Number.isFinite(price) && price > 0 && price <= budgetMax;
  return Number.isFinite(price) && price > 0 && price >= range.min && price <= range.max;
}

export function parseWineBudget(input) {
  const text=String(input).trim();
  if(!/^(?:\d{1,7}(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3}){1,2}(?:,\d{1,2})?)$/.test(text))return null;
  const localized=text.includes(',')||/\.\d{3}(?:\.|$)/.test(text);
  const budget=Number(localized?text.replaceAll('.','').replace(',','.'):text);
  return budget>=0.01&&budget<=9999999.99?budget:null;
}

// Consulted: Vivino's guides to beef and fish, and WSET's guides to acidity and food.
// General rules require the relevant traits on the individual wine's record.
function foodMatch(wine, choice) {
  if(choice === 'nenhuma')return {rank:0, reason:''};
  const group = SOMMELIER_FOOD[choice]?.group || choice;
  const direct = wine.harmoniza_com.includes(group);
  const {tipo_vinho:type, corpo:body, estilo:style, acidez:acid, taninos:tannins} = wine;
  const dry = style === 'seco';
  const fresh = ['media','alta'].includes(acid);
  let reason = '';
  if(choice === 'massa_tomate' && type === 'tinto' && dry && acid === 'alta')
    reason = 'a acidez alta do tinto acompanha a acidez do molho de tomate';
  if(choice === 'massa_cremosa' && type === 'branco' && dry && fresh)
    reason = 'a acidez do branco seco equilibra a cremosidade do molho';
  if(choice === 'carne' && type === 'tinto' && dry && body !== 'leve' && ['media','alta'].includes(tannins))
    reason = 'o corpo e os taninos do tinto acompanham a intensidade da carne vermelha';
  if(choice === 'peixe' && !direct && dry && fresh && body === 'leve' &&
      (type === 'branco' || (type === 'tinto' && tannins === 'baixa')))
    reason = 'o corpo leve e a acidez combinam com peixes de sabor delicado';
  if(choice === 'peixe' && type === 'tinto' && tannins !== 'baixa')return null;
  if(choice.startsWith('massa_'))return reason ? {rank:direct?3:1, reason} : null;
  if(direct)return {rank:3, reason:'harmoniza com '+FOOD[group].toLowerCase()};
  return reason ? {rank:1, reason} : null;
}

// General style clues are used only when the catalog entry contains wine facts.
const wineText = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

function inferWineProfile(product) {
  const type=product.tipo_vinho;
  if(!TYPE[type])return null;
  const grapes=wineText(product.uvas?.join(' '));
  const source=wineText([product.name,product.descricao_curta,product.descricao_longa,product.description].join(' '));
  if(!product.category || (!grapes && !product.descricao_curta && !product.descricao_longa && !product.description))return null;
  const label=wineText(product.name);
  const full=/\b(cabernet sauvignon|syrah|shiraz|tannat|petit verdot|primitivo|zinfandel|touriga nacional|malbec)\b/.test(grapes);
  const light=/\b(gamay|pinot noir|sauvignon blanc|pinot grigio|pinot gris|albarino|alvarinho|verdejo)\b/.test(grapes);
  const highAcid=/\b(sauvignon blanc|riesling|chenin blanc|albarino|alvarinho|sangiovese|nebbiolo|gamay|barbera)\b/.test(grapes);
  const explicitlySweet=/\b(moscatel|demi[ -]sec|doux|doce|sweet|suave|demi[ -]sweet)\b/.test(label)||/\b(?:vinho|estilo) (?:doce|suave)\b/.test(source);
  const explicitlyDry=/\bbrut\b/.test(label)||/\b(?:vinho|tinto|branco|rose|estilo) seco\b/.test(source);
  const plausiblyDry=type==='tinto'&&/\b(cabernet sauvignon|cabernet franc|merlot|malbec|pinot noir|sangiovese|syrah|shiraz|gamay|nebbiolo|tempranillo)\b/.test(grapes);
  const notes=suggestWineFacts({description:source});
  const body=product.corpo||notes.corpo||(full&&!light&&type==='tinto'?'encorpado':light&&!full&&['tinto','branco'].includes(type)?'leve':null);
  const style=product.estilo||notes.estilo||(explicitlySweet?'doce':explicitlyDry||plausiblyDry?'seco':null);
  const tannins=product.taninos||(type==='tinto'&&full&&!light?'media':type==='tinto'&&light&&!full?'baixa':null);
  return {...product,corpo:body,estilo:style,acidez:product.acidez||(highAcid?'alta':null),taninos:tannins,
    harmoniza_com:product.harmoniza_com||[],ocasioes:product.ocasioes||[]};
}

function generalPairing(wine, choice) {
  const documented=foodMatch(wine,choice);
  if(documented)return documented;
  const type=wine.tipo_vinho;
  const dry=wine.estilo==='seco';
  if(choice==='carne'&&type==='tinto'&&wine.estilo!=='doce')
    return {rank:1,reason:'tintos são um ponto de partida para carne vermelha'};
  if(choice==='massa_tomate'&&type==='tinto'&&wine.estilo!=='doce'&&wine.acidez==='alta')
    return {rank:1,reason:'um tinto com acidez tende a acompanhar molho de tomate'};
  if(choice==='massa_cremosa'&&type==='branco'&&((wine.acidez==='alta'&&wine.estilo!=='doce')||dry))
    return {rank:1,reason:'brancos frescos são uma opção para molhos cremosos'};
  if(choice==='peixe'&&(['branco','rose'].includes(type)||type==='espumante'&&dry)&&wine.estilo!=='doce')
    return {rank:1,reason:'esse tipo de vinho é uma opção para peixe ou frutos do mar'};
  if(choice==='queijo'&&['tinto','branco','rose','espumante','fortificado'].includes(type))
    return {rank:1,reason:'é uma opção para queijos; o melhor par depende do tipo de queijo'};
  return null;
}

export function recommendWines(products, answers) {
  const ranked = [];
  for(const product of products){
    if(product.active!==true||isAlcoholFreeWine(product)!==(answers.taste==='sem_alcool')||!wineInBudget(product.price,answers))continue;
    const confirmed=profileComplete(product);
    const profile=confirmed?product:inferWineProfile(product);
    if(!profile)continue;
    const taste=['surpresa','sem_alcool'].includes(answers.taste)||profile.corpo===answers.taste||profile.estilo===answers.taste||(answers.taste==='suave'&&profile.estilo==='doce');
    if(!taste)continue;
    const pairing=confirmed?foodMatch(profile,answers.food):generalPairing(profile,answers.food);
    if(!pairing)continue;
    const occasion=profile.ocasioes.includes(answers.occasion);
    const type=profile.tipo_vinho;
    const occasionFit=occasion?2:
      (answers.occasion==='comemoracao'&&type==='espumante')||(answers.occasion==='churrasco'&&type==='tinto')||
      (answers.occasion==='jantar_a_dois'&&['rose','espumante'].includes(type))?1:0;
    ranked.push({product,pairing,occasion,occasionFit,estimated:!confirmed});
  }
  ranked.sort((a,b)=>Number(a.estimated)-Number(b.estimated)||b.pairing.rank-a.pairing.rank||b.occasionFit-a.occasionFit||
    a.product.price-b.product.price||a.product.name.localeCompare(b.product.name,'pt-BR'));
  return {results:ranked.slice(0,3)};
}

export function wineReason(hit, answers) {
  const p=hit.product;
  const facts=[BODY[p.corpo]&&'corpo '+BODY[p.corpo].toLowerCase(),STYLE[p.estilo]&&'estilo '+STYLE[p.estilo].toLowerCase()].filter(Boolean);
  if(p.aromas?.length)facts.push('aromas de '+p.aromas.slice(0,3).join(', '));
  const matches=[];
  if(hit.occasion)matches.push('indicado para '+OCCASION[answers.occasion].toLowerCase());
  if(hit.pairing.reason)matches.push(hit.pairing.reason);
  if(answers.budget!=='qualquer')matches.push('dentro do orçamento');
  const parts=[facts.join(', '),...matches].filter(Boolean);
  if(hit.estimated)parts.push('sugestão estimada a partir do tipo, das uvas ou da descrição do catálogo');
  const reason=parts.join(' · ').replace(/^./,c=>c.toUpperCase());
  return reason?reason+'.':'Seleção baseada nas suas escolhas.';
}

export function wineOverview(wine) {
  const short = wine.descricao_curta?.trim();
  const text = [short?.includes('|') ? '' : short, wine.descricao_longa, wine.sabor_resumo, wine.description]
    .find(value => value?.trim())?.trim().replace(/\s+/g, ' ') || '';
  if(text.length <= 220)return text;
  const excerpt = text.slice(0, 219);
  const sentenceEnd = excerpt.lastIndexOf('. ');
  if(sentenceEnd >= 80)return excerpt.slice(0, sentenceEnd + 1);
  const wordEnd = excerpt.lastIndexOf(' ');
  return (wordEnd >= 80 ? excerpt.slice(0, wordEnd) : excerpt) + '…';
}

export function generateWineCopy(p) {
  const type=TYPE[p.tipo_vinho];
  const style=STYLE[p.estilo]?.toLowerCase();
  const body=BODY[p.corpo]?.toLowerCase();
  const aromas=p.aromas?.filter(Boolean)||[];
  const first=[type,style,body&&'de corpo '+body].filter(Boolean).join(' ');
  const grape=p.uvas?.length?'Uvas '+p.uvas.join(', ')+'.':'';
  const nose=aromas.length?'Aromas de '+aromas.join(', ')+'.':'';
  const match=p.ocasioes?.length?'Indicado para '+p.ocasioes.map(value=>OCCASION[value]?.toLowerCase()).filter(Boolean).join(', ')+'.':'';
  const sensory=[body&&'corpo '+body,style&&'estilo '+style].filter(Boolean).join(' e ');
  const mouth=sensory?sensory[0].toUpperCase()+sensory.slice(1)+'.':'';
  const short=[first&&first+'.',aromas.length&&'Aromas de '+aromas.slice(0,2).join(' e ')+'.'].filter(Boolean).join(' ');
  return {descricao_curta:short.length>140?short.slice(0,139).trimEnd()+'…':short,
    descricao_longa:[grape,nose,match].filter(Boolean).join('\n')||mouth,
    sabor_resumo:mouth,
    perfil_cliente:sensory?'Para quem procura '+sensory+'.':''};
}

export function suggestWineFacts(p) {
  const source=(p.description||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  const suggestions={};
  const body=source.match(/\b(?:corpo|paladar)\s*[:–-]?\s*(leve|medio|encorpado)\b/);
  const style=source.match(/\b(?:vinho|tinto|branco|rose|estilo|tipo)\s*[:–-]?\s*(seco|suave|doce)\b/);
  if(body&&!p.corpo)suggestions.corpo=body[1];
  if(style&&!p.estilo)suggestions.estilo=style[1];
  return suggestions;
}
