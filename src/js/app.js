import { loadAdminProducts, matchesAdminProduct } from './admin-products.mjs';
import { mountDiscountPins } from './admin-discount-pins.mjs';
import { normalizeWhatsApp, whatsappError, validDeliveryAddress, mergeCartItems, checkoutFields, readCheckoutDraft, saveCheckoutDraft, clearCheckoutDraft } from './customer-journey.mjs';
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";
import { bindEmailFeedback, createEmailPolicy, emailErrorKind, withEmailTimeout } from './email-requests.mjs';
import { setupSignupConfirmation, signupReturnFrom } from './signup-confirmation.mjs';

import { readAssurance, setupMfaChallenge, setupMfaSettings } from './mfa.mjs';
import { captchaErrorMessage, requestCaptcha } from './turnstile.mjs';
import { printSaleReceipt } from './sale-receipt.mjs?v=cupom-termico-20261201';
import { salesOrderStatus, salesPaymentStatus } from './sales-feedback.mjs';
import { hasPendingSaleOperation, registerSaleOperation } from './sale-operation.mjs';
import { CheckoutOperationError, hasPendingCheckout, registerCheckoutOperation, resolveCheckoutOperation } from './checkout-operation.mjs';
import { PROFILE_FIELDS, GIFT_OCCASION } from './catalog-profile.mjs';
import { ALCOHOL_FREE_COLLECTION, ALCOHOL_FREE_WINES, EXTRA_COLLECTIONS, PREMIUM_WINE_PRICE, catalogWineType, isAlcoholFreeCollection, matchExtraCollection, matchWineCollection } from './catalog-collections.mjs';
import {authProject,catalogImageUrl,listingColumns} from './catalog-source.mjs?v=cloudflare-only';
import { matchesCatalogSearch, matchesWineShortcut, wineShortcuts, wineVintage, wineVolume, productDisplayName, productDescription } from './catalog-shopping.mjs?v=legendas-litragem-v1';

const favoritesKey='milao_catalog_favorites';
let favoriteIds=readFavorites();
function readFavorites(){
 try{
  const items=JSON.parse(localStorage.getItem(favoritesKey)||'[]');
  return new Set(Array.isArray(items)?items.filter(id=>typeof id==='string'&&id):[]);
 }catch{return new Set();}
}

function storedGiftKits(owner) {
 try { const items=JSON.parse(localStorage.getItem('milao_gift_kits_'+(owner||'guest'))||'[]'); return Array.isArray(items)?items:[]; }
 catch { return []; }
}
let giftKits=storedGiftKits(null);
let cartLoadSequence=0;
let experiences;
async function runCatalogExperience(method,...args) {
 try {
   experiences ||= import('./catalog-experiences.mjs?v=amadurecimento-v2').then(module=>{
     module.configureFeatures({supa,catalogPrice,add,openCart,waLink,toast,favoriteButton,saveGiftKit:kit=>{
       const existing=giftKits.findIndex(item=>item.id===kit.id);
       if(existing>=0)giftKits.splice(existing,1,kit);
       else if(giftKits.length>=5)throw Error('Limite de cinco kits por pedido.');
       else giftKits.push(kit);
       saveCart();
     }});
     return module;
   });
   await (await experiences)[method](...args);
 } catch (error) { experiences=null;toast(error.message||'Não foi possível abrir este recurso.'); }
}
document.addEventListener('click',event=>{
 const opener=event.target.closest('[data-catalog-feature]');
 if(!opener)return;
 event.preventDefault();
 runCatalogExperience(opener.dataset.catalogFeature);
});
try {
 if(!localStorage.getItem('milao_sommelier_visto')){
   document.querySelector('.sommelier-launch')?.classList.add('first-visit');
   localStorage.setItem('milao_sommelier_visto','1');
 }
} catch {}
const initialProductId=new URLSearchParams(location.search).get('produto');
if(initialProductId&&!new URLSearchParams(location.search).has('admin')&&!new URLSearchParams(location.search).has('vendas')){
 runCatalogExperience('openWineDetails',initialProductId);
}


const passwordFields = document.querySelectorAll(
  'input[type="password"][autocomplete="current-password"], input[type="password"][autocomplete="new-password"]',
);
for (const input of passwordFields) {
  const field = document.createElement('div');
  field.className = 'password-field';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'password-toggle';
  toggle.setAttribute('aria-controls', input.id);
  toggle.setAttribute('aria-label', input.id === 'recoveryConfirmPassword' ? 'Mostrar confirmação da senha' : 'Mostrar senha');
  toggle.innerHTML = '<svg class="store-icon" aria-hidden="true"><use></use></svg>';
  const icon = toggle.querySelector('use');
  const setVisibility = visible => {
    input.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    icon.setAttribute('href', visible ? '/src/icons.svg#eye-off' : '/src/icons.svg#eye');
  };
  toggle.addEventListener('click', () => setVisibility(input.type === 'password'));
  input.form.addEventListener('reset', () => setVisibility(false));
  input.before(field);
  field.append(input, toggle);
  setVisibility(false);
}

const signupReturn = signupReturnFrom(new URL(location.href));

let emailStorage;
try { emailStorage = window.localStorage; } catch { /* Restricted browser storage. */ }
const emailPolicy = createEmailPolicy({ storage: emailStorage, locks: navigator.locks });
const emailFetch = withEmailTimeout(emailPolicy);
const recoveryUrl = new URL('/?senha=recuperar', location.origin);
function readRecoveryReturn(url) {
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const type = query.get('type') || fragment.get('type');
  const code = query.get('code') || fragment.get('code');
  const explicitReturn = query.get('senha') === 'recuperar' || type === 'recovery';
  // Supabase may return a PKCE code to the Site URL without our route marker.
  // An unmarked root code still needs the isolated recovery verifier.
  const rootCode = url.pathname === '/' && query.has('code') && !type;
  if (!explicitReturn && !rootCode) return null;

  if (fragment.has('token_hash') || query.has('token_hash')) {
    const hashes = fragment.getAll('token_hash');
    const tokenHash = hashes[0] || '';
    const valid = explicitReturn && (!type || type === 'recovery')
      && hashes.length === 1 && /^[A-Za-z0-9_-]{1,512}$/.test(tokenHash)
      && !query.has('token_hash') && !code && !fragment.has('access_token')
      && !query.has('error') && !fragment.has('error')
      && !query.has('error_code') && !fragment.has('error_code');
    return { tokenHash: valid ? tokenHash : null };
  }

  return {
    code: !type || type === 'recovery' ? code : null,
    flowId: query.get('sb_flow_id') || fragment.get('sb_flow_id'),
    errorCode: query.get('error_code') || fragment.get('error_code'),
    failed: query.has('error') || fragment.has('error'),
  };
}

let recoveryCallback = readRecoveryReturn(new URL(location.href));
const recoveryReturn = Boolean(recoveryCallback);
let recoveryOpen = recoveryReturn;
let recoveryStarting = recoveryReturn;
function useDedicatedSalesSession(){
  if (recoveryReturn || new URLSearchParams(location.search).get('vendas') !== '1'
    || history.state?.salesFromAccount === true) return false;
  try {
    const tabId = sessionStorage.getItem('emporio_sales_tab');
    if (tabId && sessionStorage.getItem('emporio-sales-'+tabId)) return true;
    const project = new URL(authProject[0]).hostname.split('.')[0];
    return !localStorage.getItem('sb-'+project+'-auth-token');
  } catch {
    return true;
  }
}
const dedicatedSalesSession = useDedicatedSalesSession();
if (recoveryReturn) history.replaceState(history.state, '', '/');

function salesAuthStorage(){
  if(!dedicatedSalesSession)return {};
  const tabKey='emporio_sales_tab';
  try{
    const id=sessionStorage.getItem(tabKey)||crypto.randomUUID();
    sessionStorage.setItem(tabKey,id);
    return {storage:sessionStorage,storageKey:'emporio-sales-'+id};
  }catch{
    const memory=new Map();
    return {storageKey:'emporio-sales-'+crypto.randomUUID(),storage:{
      getItem:key=>memory.get(key)??null,
      setItem:(key,value)=>memory.set(key,value),
      removeItem:key=>memory.delete(key)
    }};
  }
}
const supa = createClient(...authProject, {
  global: { fetch: emailFetch },
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: !recoveryReturn, ...salesAuthStorage() },
});

const mfaChallenge = setupMfaChallenge(document.getElementById('mfaChallenge'));
const mfaSettingsToggle = document.getElementById('mfaSettingsToggle');
const mfaSettings = setupMfaSettings({
  auth: supa.auth,
  panel: document.getElementById('mfaSettings'),
  toggle: mfaSettingsToggle,
  refresh: async () => {
    if (await refreshAuth() && mfaEnrollmentPending) {
      mfaEnrollmentPending = false;
      await finishLogin();
    }
  },
});
let mfaEnrollmentUserId;
let mfaEnrollmentPending = false;
mfaSettingsToggle.onclick = () => {
  const userId = currentUser?.id || mfaEnrollmentUserId;
  if (userId) mfaSettings.open(userId);
};

let recoveryClient;
function getRecoveryClient() {
  if (!recoveryClient) {
    const storageKey = 'emporio-password-recovery';
    const memory = new Map();
    // Only the PKCE verifier persists across navigations. The recovery
    // session is kept apart from the storefront session and stays in memory.
    const storage = {
      getItem: key => key === storageKey ? memory.get(key) ?? null : localStorage.getItem(key),
      setItem: (key, value) => key === storageKey ? memory.set(key, value) : localStorage.setItem(key, value),
      removeItem: key => key === storageKey ? memory.delete(key) : localStorage.removeItem(key),
    };
    recoveryClient = createClient(...authProject, {
      global: { fetch: emailFetch },
      auth: { flowType: 'pkce', storageKey, storage, autoRefreshToken: false, detectSessionInUrl: false },
    }).auth;
  }
  return recoveryClient;
}
let WA='556236367239';
const paymentLabels = {pix:'Pix',dinheiro:'Dinheiro',cartao_entrega:'Cartão na entrega'};
const isStrongPassword = value => value.length>=8 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value);
let currentUser = null;
let isAdmin = false;
let isSalesStaff = false;
const accountPanels = document.getElementById('accountPanels');
const salesOpenButton = document.getElementById('salesOpenBtn');
const adminOpenButton = document.getElementById('adminOpenBtn');
const adminRefreshInterval = 20_000;
let adminRefreshTimer = null;
let adminRefreshDueAt = null;
let adminRefreshInFlight = false;
let adminDashboardRequest = 0;
let adminOrderFeed = null;
let activeAdminArea = 'finance';
let adminOrderQuery = {search:'',filter:'all',cursors:[null]};
let adminOrderSearchTimer;
let catalogLoadedDay = null;
let catalogLoadedAt = 0;
let catalogSnapshot = null;
let catalogRequest = null;
let salesWorkspaceRequest = 0;
const searchKey = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').trim();
function isDailyPromotion(product, day = storeDay()) {
 const regular=Number(product.regularPrice??product.price),offer=Number(product.promotion_price);
 return product.promotion_day===day && offer>0 && offer<regular;
}
function catalogPrice(product, day = storeDay()) {
 return isDailyPromotion(product,day)?Number(product.promotion_price):Number(product.regularPrice??product.price);
}
function loadProducts(){
  if(catalogRequest)return catalogRequest;
  catalogRequest=refreshProducts().finally(()=>{catalogRequest=null;});
  return catalogRequest;
}
async function refreshProducts(){
  let data;
  try{
    if(['localhost','127.0.0.1'].includes(location.hostname)){
      const result=await supa.from('products').select(listingColumns).eq('active',true).order('name');
      if(result.error)throw result.error;
      data=result.data;
    }else{
      const response=await fetch('/api/catalog',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('Catálogo indisponível.');
      data=await response.json();
    }
    if(!Array.isArray(data))throw Error('Catálogo inválido.');
  }catch(error){
    console.error('Falha ao carregar produtos:',error);
    if(!catalogLoadedAt)toast('Não foi possível atualizar o catálogo.');
    return false;
  }
  const day=storeDay(), snapshot=JSON.stringify(data);
  catalogLoadedAt=Date.now();
  if(catalogLoadedDay===day&&catalogSnapshot===snapshot)return true;
  catalogSnapshot=snapshot;
  catalogLoadedDay=day;
  products=data.filter(p=>p.categoria_kit!=='embalagem').map(p=>{
    const price=catalogPrice(p,day);
    return {...p,image_url:catalogImageUrl(p.image_url),price,regularPrice:Number(p.price),oldPrice:price<Number(p.price)?Number(p.price):Number(p.compare_at_price)||null};
  });
  renderFilters();renderProducts();renderCountries();
  if(currentCollection)renderCollectionProducts();
  renderFavorites();
  renderCart();
  return true;
}
const catalogRefreshInterval=30000;
function refreshVisibleCatalog(){
 if(document.hidden||isAdminDashboardOpen()||document.body.classList.contains('sales-mode'))return;
 if(catalogLoadedDay!==storeDay()||Date.now()-catalogLoadedAt>=catalogRefreshInterval)loadProducts();
}
document.addEventListener('visibilitychange',refreshVisibleCatalog);
window.setInterval(()=>{
 const section=document.getElementById('catalogo');
 const bounds=section?.getBoundingClientRect();
 if(currentCollection||document.getElementById('cartDrawer').classList.contains('open')||
    (!section?.hidden&&bounds&&bounds.top<window.innerHeight&&bounds.bottom>0))refreshVisibleCatalog();
},catalogRefreshInterval);
function readStoredCart(key) {
  try {
    const items=JSON.parse(localStorage.getItem(key)||'{}');
    return items && typeof items==='object' && !Array.isArray(items) ? items : {};
  } catch (_) {
    return {};
  }
}
let cartWrites = Promise.resolve();
let cartLoads = null;
let cartRevision = 0;
let cartReadyOwner = null;
const cartDirtyKey = owner => 'milao_cart_dirty_' + owner;
const guestCartKey = 'milao_cart_guest';
const guestKitKey = 'milao_gift_kits_guest';

async function loadCartForUser(user) {
  const request = ++cartLoadSequence;
  clearTimeout(cartSaveTimer);
  cartOwnerId = user?.id || null;
  cartReadyOwner = null;
  cart = readStoredCart(cartOwnerId ? 'milao_cart_'+cartOwnerId : guestCartKey);
  giftKits = storedGiftKits(cartOwnerId);
  renderCart();
  if (!user) { cartLoads = null; return; }

  const initialRevision = cartRevision;
  const read = (async () => {
    await cartWrites;
    if (request !== cartLoadSequence) return false;
    const {data,error} = await supa.from('customer_carts').select('items,gift_kits').eq('user_id',user.id).maybeSingle();
    if (request !== cartLoadSequence) return false;
    if (error) { toast('Não foi possível sincronizar sua sacola.'); return false; }
    const guestItems = localStorage.getItem(guestCartKey);
    const guestKitSnapshot = localStorage.getItem(guestKitKey);
    const guestCart = readStoredCart(guestCartKey);
    const dirty = localStorage.getItem(cartDirtyKey(user.id));
    const guestKits = storedGiftKits(null);
    const knownItems = data?.items && !Array.isArray(data.items) ? data.items : cart;
    const knownKits = Array.isArray(data?.gift_kits) ? data.gift_kits : giftKits;
    const edited = cartRevision !== initialRevision;
    cart = mergeCartItems(edited ? mergeCartItems(knownItems,cart) : dirty ? cart : knownItems, guestCart);
    giftKits = [...new Map([...(dirty || edited ? giftKits : knownKits),...guestKits].map(kit=>[kit.id,kit])).values()].slice(0,5);
    cartReadyOwner = user.id;
    saveCart(false);
    if (!data || Object.keys(guestCart).length || guestKits.length || edited || dirty) {
      const saved = await persistCart();
      if (saved && request === cartLoadSequence) {
        if (localStorage.getItem(guestCartKey) === guestItems) localStorage.removeItem(guestCartKey);
        if (guestKits.every(kit=>giftKits.some(k=>k.id===kit.id)) && localStorage.getItem(guestKitKey) === guestKitSnapshot) {
          localStorage.removeItem(guestKitKey);
        }
      }
    }
    return true;
  })();
  cartLoads = read;
  try { await read; }
  catch { if (request === cartLoadSequence) toast('Não foi possível sincronizar sua sacola.'); }
  finally { if (cartLoads === read) cartLoads = null; }
}

function persistCart() {
  const owner = cartOwnerId;
  if (!owner) return Promise.resolve(true);
  if (cartReadyOwner !== owner) return Promise.resolve(false);
  const dirty = localStorage.getItem(cartDirtyKey(owner));
  const payload = {user_id:owner,items:{...cart},gift_kits:[...giftKits],updated_at:new Date().toISOString()};
  const write = cartWrites.then(async () => {
    if (currentUser?.id !== owner) return false;
    const {error} = await supa.from('customer_carts').upsert(payload,{onConflict:'user_id'});
    if (!error && localStorage.getItem(cartDirtyKey(owner)) === dirty) localStorage.removeItem(cartDirtyKey(owner));
    return !error;
  }).catch(() => false);
  cartWrites = write;
  return write;
}
function showAdminWelcomeNotification(userId){
  if (!userId || currentUser?.id !== userId || !isAdminDashboardOpen()) return;
  if (document.documentElement.dataset.signature) {
    document.addEventListener('signature:finished', () => showAdminWelcomeNotification(userId), { once: true });
    return;
  }
  const key='milao_admin_welcome_'+userId;
  try{if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,'1');}catch(_){}
  let layer=document.getElementById('adminWelcomeNotice');
  if(!layer){
    layer=document.createElement('div');layer.id='adminWelcomeNotice';layer.className='admin-welcome-notice';
    layer.setAttribute('role','dialog');layer.setAttribute('aria-modal','true');layer.setAttribute('aria-labelledby','adminWelcomeTitle');
    layer.innerHTML='<div class="admin-welcome-card"><button class="admin-welcome-close" type="button" aria-label="Fechar aviso">×</button><div class="admin-welcome-mark">M</div><div class="admin-welcome-kicker">EMPÓRIO MILÃO · ÁREA DO PROPRIETÁRIO</div><h2 id="adminWelcomeTitle">Seja bem-vindo, Sr. Luiz.</h2><p>Sua empresa, sua visão. Vamos em frente.</p><div class="admin-welcome-rule"></div></div>';
    document.body.appendChild(layer);
    layer.querySelector('.admin-welcome-close').addEventListener('click',()=>layer.classList.remove('is-visible'));
    layer.addEventListener('click',e=>{if(e.target===layer)layer.classList.remove('is-visible');});
  }
  requestAnimationFrame(()=>layer.classList.add('is-visible'));
  window.setTimeout(()=>layer.classList.remove('is-visible'),5600);
}
let authRefreshQueue = Promise.resolve();
let profileRevision = 0;

let customerOrdersRequest = 0;
async function refreshCustomerOrders(userId) {
  const request=++customerOrdersRequest;
  const box=document.getElementById('customerOrders');
  const {data:orders,error:ordersError}=await supa.from('orders').select('id,status,payment_status,total_amount,created_at,order_items(product_name,quantity)').eq('user_id',userId).order('created_at',{ascending:false}).limit(20);
  if(currentUser?.id!==userId || request!==customerOrdersRequest)return;
  if(ordersError){if(!box.querySelector?.('.customer-order'))box.textContent='Não foi possível carregar seus pedidos agora.';}
  else if(!orders?.length){box.innerHTML='<h3>Meus pedidos</h3><p>Você ainda não fez nenhum pedido.</p>';}
  else{
    const labels={received:'Recebido',confirmed:'Confirmado',preparing:'Em preparação',out_for_delivery:'Saiu para entrega',completed:'Concluído',cancelled:'Cancelado'};
    const payments={pending:'Aguardando pagamento',paid:'Pagamento confirmado',failed:'Pagamento não realizado',refunded:'Pagamento estornado'};
    box.innerHTML='<h3>Meus pedidos</h3>'+orders.map(o=>'<article class="customer-order"><b>Pedido #'+escapeHtml(o.id.slice(0,8))+'</b><div class="customer-order-statuses"><span'+(o.status==='cancelled'?' class="customer-order-cancelled"':'')+'>'+escapeHtml(labels[o.status]||o.status)+'</span><span class="customer-payment-status">'+escapeHtml(payments[o.payment_status]||'Pagamento não informado')+'</span></div><small>'+new Date(o.created_at).toLocaleString('pt-BR')+' · '+brl(Number(o.total_amount))+'</small><p>'+((o.order_items||[]).map(i=>escapeHtml(i.quantity+'x '+i.product_name)).join(' · '))+'</p></article>').join('');
  }
}


function refreshAuth(){
  // Login and the SDK auth callback can both run during the same transition.
  const refresh = authRefreshQueue.then(updateAuthState);
  authRefreshQueue = refresh.catch(() => {});
  return refresh;
}

async function updateAuthState(){
  if (recoveryOpen) return;
  const assurance = await readAssurance(supa.auth);
  if (recoveryOpen) return;
  let session = assurance.session;
  let staffSetupRequired = false;
  let requirementsUnavailable = false;
  if (session) {
    const { data, error } = await supa.rpc('account_mfa_requirements');
    if (recoveryOpen) return;
    requirementsUnavailable = Boolean(error) || typeof data?.ready !== 'boolean';
    staffSetupRequired = !requirementsUnavailable && !data.ready
      && (data.admin === true || data.sales === true) && assurance.level === 'aal1';
    if (!data?.ready && !staffSetupRequired) requirementsUnavailable = true;
  }

  const modal = document.getElementById('accountModal');
  const enrollmentUserId = staffSetupRequired ? session.user.id : null;
  const newEnrollment = enrollmentUserId && enrollmentUserId !== mfaEnrollmentUserId;
  mfaEnrollmentUserId = enrollmentUserId;
  if (staffSetupRequired) mfaEnrollmentPending = true;
  else if (assurance.state === 'signed-out') mfaEnrollmentPending = false;
  modal.classList.toggle('mfa-required', staffSetupRequired);
  const staffNotice = document.getElementById('mfaStaffNotice');
  staffNotice.hidden = !staffSetupRequired;
  if (staffSetupRequired || requirementsUnavailable) session = null;

  if (assurance.state === 'challenge' || assurance.state === 'unavailable' || requirementsUnavailable) {
    if (isAdminDashboardOpen()) stopAdminRefresh();
    document.body.classList.remove('admin-mode', 'sales-mode');
    document.getElementById('adminPage').hidden = true;
    mfaChallenge.show({
      auth: supa.auth,
      userId: assurance.userId,
      retry: async () => {
        if (requirementsUnavailable) await supa.auth.refreshSession();
        if (await refreshAuth()) await finishLogin();
      },
      cancel: async () => {
        const { error } = await supa.auth.signOut({ scope: 'local' });
        if (error) throw error;
        await refreshAuth();
      },
      verified: async () => { if (await refreshAuth()) await finishLogin(); },
    });
  } else mfaChallenge.close(supa.auth);
  if (!session && isAdminDashboardOpen()) closeAdminPage();
  await signupConfirmation.check(session);
  if (recoveryOpen) return;
  const nextUser=session?.user||null;
  mfaSettings.retain(nextUser?.id || mfaEnrollmentUserId);
  const changed=currentUser?.id!==nextUser?.id;
  const previousUserId=currentUser?.id;
  if(changed){customerOrdersRequest++;document.getElementById('customerOrders').textContent='';}
  currentUser=nextUser;isAdmin=false;isSalesStaff=false;
  if(changed){
    currentProfile=null;
    profileRevision++;
    clearCheckoutDraft(sessionStorage,previousUserId);
    restoreCheckout(null, null);
  }
  const cartLoading = !dedicatedSalesSession && (changed || (nextUser && cartReadyOwner!==nextUser.id)) ? loadCartForUser(nextUser) : null;
  document.getElementById('accountTitle').textContent=nextUser?'Minha conta':'Login';
  accountPanels.hidden = true;
  salesOpenButton.hidden = true;
  adminOpenButton.hidden = true;
  if(currentUser){
    const {data:adminData,error:adminError}=await supa.rpc('is_admin');
    isAdmin=!adminError && adminData===true;
    if(adminError)console.error('Falha ao verificar permissão ADM:',adminError);
    if (!isAdmin && isAdminDashboardOpen()) closeAdminPage();
    const {data:salesData,error:salesError}=await supa.rpc('is_sales_staff');
    isSalesStaff=!salesError&&salesData===true;
    if(salesError)console.error('Falha ao verificar permissão de vendas:',salesError);
    const readingProfileRevision=profileRevision;
    const {data:profile,error:profileError}=await supa.from('profiles').select('full_name,email,phone,avatar_url,delivery_address').eq('id',currentUser.id).maybeSingle();
    if(!profileError && readingProfileRevision===profileRevision)currentProfile=profile||{};
    const name=currentProfile?.full_name||currentUser.user_metadata?.full_name||currentUser.email||'cliente';
    document.getElementById('accountStatus').textContent='Olá, '+name+'. Seus dados e pedidos estão vinculados a esta conta.';document.getElementById('accountBtn').textContent='Minha conta';
    document.getElementById('accountLogin').style.display='none';
    document.getElementById('accountRegister').style.display='none';
    document.getElementById('accountSigned').style.display='block';
    if(changed){
      document.getElementById('profileName').value=currentProfile?.full_name||currentUser.user_metadata?.full_name||'';
      document.getElementById('profilePhone').value=currentProfile?.phone||'';
      document.getElementById('profileAddress').value=currentProfile?.delivery_address||'';
      restoreCheckout(nextUser.id, currentProfile);
    }
    document.getElementById('profileEmail').value=currentUser.email||'';
    const avatar=document.getElementById('accountAvatar');
    avatar.innerHTML=currentProfile?.avatar_url?'<img src="'+escapeHtml(currentProfile.avatar_url)+'" alt="Foto de perfil">':escapeHtml((name.trim()[0]||'M').toUpperCase());
    document.getElementById('logoutBtn').style.display='block';
    salesOpenButton.hidden = !isSalesStaff;
    adminOpenButton.hidden = !isAdmin;
    accountPanels.hidden = !isSalesStaff && !isAdmin;
    await refreshCustomerOrders(currentUser.id);
    await cartLoading;
  }else{
    document.getElementById('accountStatus').textContent='Entre com seu e-mail e senha ou crie sua conta.';document.getElementById('accountBtn').textContent='Entrar';
    document.getElementById('accountLogin').style.display=staffSetupRequired?'none':'block';
    document.getElementById('accountRegister').style.display=staffSetupRequired?'none':'block';
    document.getElementById('accountSigned').style.display='none';
    document.getElementById('customerOrders').innerHTML='';
    await cartLoading;
  }
  if (staffSetupRequired) {
    document.body.classList.remove('admin-mode', 'sales-mode');
    document.getElementById('adminPage').hidden = true;
    document.getElementById('accountSigned').style.display = 'block';
    document.getElementById('accountSettings').style.display = 'block';
    document.getElementById('accountBtn').textContent = 'Minha conta';
    modal.classList.add('open');
    if (newEnrollment) {
      staffNotice.focus();
      mfaSettings.open(mfaEnrollmentUserId);
    }
  }
  return session;
}


let products=[{"id": "suco-honest-acerola", "name": "Suco Honest Acerola 900 ml", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Bebida de fruta para servir bem gelada."}, {"id": "suco-honest-maracuja", "name": "Suco Honest Maracujá 900 ml", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Sabor tropical e refrescante."}, {"id": "suco-honest-frutas-vermelhas", "name": "Suco Honest Frutas Vermelhas 900 ml", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Combinação frutada para diferentes momentos."}, {"id": "suco-honest-morango-limao", "name": "Suco Honest Morango com Limão 900 ml", "category": "Sucos", "country": "Brasil", "price": 13.9, "oldPrice": null, "description": "Mistura de morango e limão em 900 ml."}, {"id": "suco-honest-morango-maracuja", "name": "Suco Honest Morango com Maracujá", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Combinação de frutas com perfil tropical."}, {"id": "suco-prats-uva", "name": "Suco Prats Uva Integral 900 ml", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Suco integral de uva."}, {"id": "suco-prats-laranja", "name": "Suco Prats Laranja Integral 900 ml", "category": "Sucos", "country": "Brasil", "price": 19.99, "oldPrice": null, "description": "Suco integral de laranja."}, {"id": "suco-casa-madeira", "name": "Suco Tinto de Uva Casa Madeira 1 L", "category": "Sucos", "country": "Brasil", "price": 29.99, "oldPrice": null, "description": "Suco tinto de uva em embalagem de 1 litro."}, {"id": "suco-jumju", "name": "Suco de Uva Jumju 238 ml", "category": "Sucos", "country": "Coreia do Sul", "price": 3.99, "oldPrice": null, "description": "Bebida de uva verde com pedaços de fruta. Servir bem gelada."}];const categories=[
 ['Vinhos','wine','Vinhos de todas as origens'],['Destilados','whisky','Destilados e licores'],['Whiskys','whisky','Scotch, bourbon e mais'],['Vinhos premium','sparkle','Rótulos especiais'],['Tintos','wine','Vinhos tintos'],['Vinho do Porto','wine','Ruby, LBV, Vintage, Tawny e mais'],['Brancos','flute','Vinhos brancos'],['Rosés','flower','Vinhos rosés'],['Espumantes','bottle','Brindes e celebrações'],['Carnes','meat','Cortes especiais'],['Utensílios','utensils','Acessórios e taças'],['Refrigerantes','drink','Bebidas sem álcool'],['Sucos','grapes','Sucos e bebidas de fruta'],['Frios','cheese','Frios e charcutaria'],['Azeites','olive','Azeites e conservas'],['Petiscos','snack','Para compartilhar'],['Queijos','cheese','Queijos especiais'],['Cervejas','beer','Cervejas e especiais'],['Gourmet & outros','sparkle','Outras descobertas']
 ,...EXTRA_COLLECTIONS
];
const countries=[['Argentina','Malbec, Bonarda e Cabernet'],['Brasil','Espumantes, Merlot e castas nacionais'],['Chile','Cabernet Sauvignon, Carménère e Sauvignon Blanc'],['França','Bordeaux, Borgonha, Rhône e Champagne'],['Itália','Sangiovese, Nebbiolo, Pinot Grigio e mais'],['Portugal','Douro, Alentejo, Dão e Vinho Verde'],['Espanha','Tempranillo, Garnacha e Cava'],['Uruguai','Tannat e outras castas'],['Estados Unidos','Napa Valley, Sonoma e Oregon'],['África do Sul','Pinotage, Chenin Blanc e blends'],['Austrália','Shiraz e Chardonnay'],['Nova Zelândia','Sauvignon Blanc e Pinot Noir']];
let activeCategory='Todos',cart=readStoredCart('milao_cart_guest'),cartOwnerId=null,currentProfile=null,cartSaveTimer=null;
const brl=v=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function storeIcon(name) {
  return '<svg class="store-icon" aria-hidden="true" focusable="false"><use href="/src/icons.svg#' + name + '"></use></svg>';
}
function productIcon(category) {
  return categories.find(([name]) => name === category)?.[1] || "sparkle";
}
function productArtHtml(product) {
  if (!product.image_url) {
    return '<div class="product-art"><span>'+storeIcon(productIcon(product.category))+'</span></div>';
  }
  const label=product.image_alt || product.name;
  const vintageNote=label.endsWith('A safra da foto pode variar.')
    ? '<small class="product-photo-note">A safra da foto pode variar.</small>' : '';
  return '<div class="product-art has-image"><img src="'+escapeHtml(product.image_url)+'" alt="'+escapeHtml(label)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.closest(\'.product-art\').classList.add(\'image-failed\');this.remove()"><span class="product-art-fallback" aria-hidden="true">'+storeIcon(productIcon(product.category))+'</span>'+vintageNote+'</div>';
}
function wineVintageBadge(product) {
  const {vintage, highlighted} = wineVintage(product);
  return vintage && highlighted ? '<p><strong>Safra cadastrada: '+escapeHtml(vintage)+'</strong></p>' : '';
}
function catalogDetailsButton(product) {
 return '<a class="product-details" href="?produto='+encodeURIComponent(product.id)+'" data-wine-details="'+escapeHtml(product.id)+'">Ver detalhes</a>';
}
function favoriteButton(product,variant=''){
 const selected=favoriteIds.has(product.id);
 return '<button class="favorite-button '+variant+'" type="button" data-favorite="'+escapeHtml(product.id)+'" aria-label="Favoritar '+escapeHtml(product.name)+'" aria-pressed="'+selected+'" title="'+(selected?'Remover dos favoritos':'Favoritar produto')+'">'+storeIcon('heart')+'</button>';
}
function syncFavoriteButtons(id){
 document.querySelectorAll('[data-favorite]').forEach(button=>{
  if(id&&button.dataset.favorite!==id)return;
  const selected=favoriteIds.has(button.dataset.favorite);
  button.setAttribute('aria-pressed',String(selected));
  button.title=selected?'Remover dos favoritos':'Favoritar produto';
 });
}
function renderFavorites(){
 const list=document.getElementById('cartFavoritesList');
 const catalog=new Map(products.map(product=>[product.id,product]));
 const saved=[...favoriteIds].reverse().map(id=>catalog.get(id)).filter(Boolean);
 list.innerHTML=saved.map(product=>'<article class="cart-favorite-row">'+cartProductArt(product)+
  '<div><b>'+escapeHtml(product.name)+'</b><span>'+brl(product.price)+'</span><button class="product-details" type="button" data-add-favorite="'+escapeHtml(product.id)+'">Adicionar à sacola</button></div>'+
  favoriteButton(product)+'</article>').join('')||
  '<p>'+ (favoriteIds.size?'Os favoritos salvos aparecerão aqui quando estiverem disponíveis no catálogo.':'Toque no coração de um produto para salvar e comprar depois.') +'</p>';
}
document.addEventListener('click',event=>{
 const favorite=event.target.closest('[data-favorite]');
 if(favorite){
  const id=favorite.dataset.favorite;
  const wasInList=Boolean(favorite.closest('#cartFavoritesList'));
  if(favoriteIds.has(id))favoriteIds.delete(id);else favoriteIds.add(id);
  try{localStorage.setItem(favoritesKey,JSON.stringify([...favoriteIds]));}catch{}
  syncFavoriteButtons(id);
  renderFavorites();
  if(wasInList)document.getElementById('cartFavoritesTitle').focus();
  toast(favoriteIds.has(id)?'Produto salvo nos favoritos.':'Produto removido dos favoritos.');
  return;
 }
 const saved=event.target.closest('[data-add-favorite]');
 if(saved&&products.some(p=>p.id===saved.dataset.addFavorite)){add(saved.dataset.addFavorite);return;}
 const details=event.target.closest('[data-wine-details]');
 if(details&&!event.defaultPrevented&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){
  event.preventDefault();
  runCatalogExperience('openWineDetails',details.dataset.wineDetails);
 }
});
window.addEventListener('storage',event=>{
 if(event.key!==favoritesKey&&event.key!==null)return;
 favoriteIds=readFavorites();
 syncFavoriteButtons();
 renderFavorites();
});
function productVolumeHtml(product) {
 const size=wineVolume(product);
 return size?'<p class="product-volume"><strong>Litragem</strong> · '+escapeHtml(size)+'</p>':'';
}
function productPriceHtml(product) {
 const previous=Number(product.oldPrice);
 const offer=previous>product.price;
 const percentage=offer?Math.round((1-product.price/previous)*100):0;
 return '<div class="prices">'+(offer?
   '<del class="was" aria-label="Preço anterior: '+brl(previous)+'">'+brl(previous)+'</del>'+
   '<span class="discount">'+storeIcon('sparkle')+' '+percentage+'% OFF</span>':'')+
   '<span class="current" aria-label="Preço atual: '+brl(product.price)+'">'+brl(product.price)+'</span></div>';
}
function toast(s){let t=document.getElementById('toast');t.textContent=s;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2200)}
const categoryDisplay = {
 "Vinhos": ["Catena Malbec","/src/images/catalogo/catena-malbec.webp"],
 "Destilados": ["Woodford Reserve","/src/images/catalogo/cardapio-woodford-reserve-distiller-s-select.webp"],
 "Whiskys": ["The Macallan 12 Sherry Oak","/src/images/catalogo/cardapio-the-macallan-12-anos-sherry-oak.webp"],
 "Vinhos premium": ["Barca Velha 2004","/src/images/barca-velha-2004.jpg"],
 "Tintos": ["Don Melchor Cabernet","/src/images/catalogo/don-melchor-cabernet-sauvignon-2023.webp"],
 "Vinho do Porto": ["Intermares Tawny","/src/images/catalogo/porto-intermares-tawny.webp"],
 "Brancos": ["Casal Garcia Branco","/src/images/catalogo/casal-garcia-vinho-verde-branco.webp"],
 "Rosés": ["Miraval Rosé","/src/images/catalogo/miraval-rose-cotes-de-provence.webp"],
 "Espumantes": ["Casa Perini Prosecco","/src/images/catalogo/casa-perini-prosecco.webp"],
 "Carnes": ["Picanha Swift Black","/src/images/produtos-categorias/picanha.jpg"],
 "Utensílios": ["Decanter de cristal"],
 "Refrigerantes": ["Coca-Cola Original","/src/images/coca-cola-original.png"],
 "Sucos": ["Prats Laranja","/src/images/catalogo/suco-prats-laranja.webp"],
 "Frios": ["Salame Italiano Ceratti","/src/images/produtos-categorias/ceratti.jpg"],
 "Azeites": ["Gallo Extra Virgem","/src/images/produtos-categorias/gallo.jpg"],
 "Petiscos": ["Castanhas Qualitá","/src/images/produtos-categorias/castanhas.jpg"],
 "Queijos": ["Brie Président","/src/images/produtos-categorias/brie.jpg"],
 "Cervejas": ["Heineken Long Neck","/src/images/produtos-categorias/heineken.jpg"],
 "Gourmet & outros": ["Geleia de Figo St. Dalfour","/src/images/produtos-categorias/dalfour.jpg"],
 "Mercearias": ["Spaghetti De Cecco","/src/images/produtos-categorias/dececco.jpg"],
 "Bebidas sem álcool": ["Garibaldi Moscatel Zero","/src/images/catalogo/garibaldi-moscatel-rose-zero-alcool.webp"],
 "Conhaque": ["Hennessy Very Special","/src/images/produtos-categorias/hennessy.jpg"],
 "Cachaça": ["Cachaça 51","/src/images/produtos-categorias/cachaca51.jpg"],
 "Licor": ["Amarula Cream","/src/images/catalogo/cardapio-amarula-cream.webp"],
 "Vermouth": ["Martini Rosso","/src/images/produtos-categorias/martini.jpg"],
 "Tequilas": ["José Cuervo Especial","/src/images/produtos-categorias/cuervo.jpg"],
 "Drinks": ["Breez Cooler Pêssego","/src/images/catalogo/breez-cooler-galiotto-pessego.webp"],
 "Gins": ["Tanqueray London Dry","/src/images/produtos-categorias/tanqueray.jpg"],
 "Aperitivos": ["Campari","/src/images/catalogo/campari-aperitivo.webp"],
 "Champagne": ["Veuve Clicquot Brut","/src/images/catalogo/veuve-clicquot-brut-yellow-label.webp"]
};
function renderCategories() {
 const grid=document.getElementById('categoryGrid');
 grid.innerHTML=categories.map(([name,icon,description])=>{
  const [product, photo]=categoryDisplay[name]??[];
  const illustration=photo
   ? '<img class="category-packshot" src="'+escapeHtml(photo)+'" alt="" width="136" height="92" loading="lazy" decoding="async">'
   : name==='Utensílios'
    ? '<span class="category-decanter"></span>'
    : '<span class="symbol">'+storeIcon(icon)+'</span>';
  const caption=product ? '<span class="category-product">'+escapeHtml(product)+'</span>' : '';
  return '<button type="button" class="category'+(activeCategory===name?' selected':'')+'" data-cat="'+escapeHtml(name)+'">'
   +'<span class="category-photo" aria-hidden="true">'+illustration+caption+'</span>'
   +'<b>'+escapeHtml(name)+'</b><small>'+escapeHtml(description)+'</small></button>';
 }).join('');
 grid.querySelectorAll('button').forEach(button=>{
  button.onclick=()=>openCollection({category:button.dataset.cat});
 });
}
function renderCountryFilter() {
  const select = document.getElementById('catalogCountry');
  const previous = select.value;
  const origins = [...new Set(products.map(product => product.country).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  select.replaceChildren(new Option('Todos os países', ''), ...origins.map(origin => new Option(origin, origin)));
  if (origins.includes(previous)) select.value = previous;
}
function renderFilters(){renderCountryFilter();let list=['Todos',...new Set(products.map(p=>p.category))];document.getElementById('activeFilters').innerHTML=list.map(c=>`<button class="chip ${(activeCategory===c||(activeCategory==='Todos'&&c==='Todos'))?'active':''}" data-filter="${c}">${c}</button>`).join('');document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{activeCategory=b.dataset.filter==='Todos'?'Todos':b.dataset.filter;renderCategories();renderFilters();renderProducts()})}
let activeWineShortcut = '';
const shortcutGroup = document.getElementById('wineShortcuts');
for (const [id, label] of wineShortcuts) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.textContent = label;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => {
    activeWineShortcut = activeWineShortcut === id ? '' : id;
    for (const shortcut of shortcutGroup.querySelectorAll('button')) {
      const selected = shortcut === button && Boolean(activeWineShortcut);
      shortcut.classList.toggle('active', selected);
      shortcut.setAttribute('aria-pressed', String(selected));
    }
    renderProducts();
  });
  shortcutGroup.append(button);
}
const recommendedIds = [
  'cardapio-catena-malbec',
  'cardapio-veuve-clicquot-brut-yellow-label',
  'cardapio-moet-chandon-imperial-brut',
  'cardapio-vik-milla-cala-2022',
  'cardapio-solaia-antinori-2021',
  'cardapio-castillo-ygay-gran-reserva-especial-marques-de-murrieta-2011',
  'cardapio-pera-manca-branco-2023-1-5-l',
  'cardapio-barca-velha-casa-ferreirinha'
];
function storeDay() {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(new Date());
}
function isWine(product) {
  return Boolean(catalogWineType(product));
}
const catalogPageSize=48;
let storefrontLimit=catalogPageSize,collectionLimit=catalogPageSize;
function renderCatalogPage(grid,list,limit,card,showMore){
 grid.innerHTML=list.slice(0,limit).map(card).join('');
 if(list.length<=limit)return;
 const more=document.createElement('button');
 more.className='product-details catalog-more';
 more.type='button';
 more.textContent='Mostrar mais produtos';
 more.onclick=()=>{
  showMore();
  grid.children[limit]?.querySelector('button, a')?.focus();
 };
 grid.append(more);
}
function renderProducts(append=false){if(append!==true)storefrontLimit=catalogPageSize;let q=document.getElementById('search').value;let sort=document.getElementById('sort').value;const country=document.getElementById('catalogCountry').value;const showingPicks=sort==='default' && !country && !q.trim() && !activeWineShortcut && activeCategory==='Todos';
const day=storeDay();
const daily=showingPicks?products.filter(p=>isDailyPromotion(p,day)):[];
const dailyIds=new Set(daily.map(p=>p.id));
document.getElementById('catalogTitle').textContent=showingPicks?(daily.length?'Promoções do dia e recomendados da casa':'Recomendados da casa'):'Resultados do catálogo';
const candidates=showingPicks?[...daily,...recommendedIds.filter(id=>!dailyIds.has(id)).map(id=>products.find(p=>p.id===id)).filter(Boolean)]:products;
let list=candidates.filter(p=>(!country||p.country===country)&&(activeCategory==='Todos'||p.category===activeCategory)&&matchesWineShortcut(p,activeWineShortcut)&&matchesCatalogSearch(p,q));if(sort==='low')list.sort((a,b)=>a.price-b.price);if(sort==='high')list.sort((a,b)=>b.price-a.price);if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name));let el=document.getElementById('productGrid');if(showingPicks && !list.length){el.textContent='Consulte o catálogo completo para explorar os rótulos disponíveis.';return;}if(!list.length&&(q.trim()||activeWineShortcut)){el.textContent='Nenhum produto com esses filtros. Tente outro termo ou ajuste a seleção.';return;}if(!list.length){el.innerHTML=`<div class="empty"><b>Essa prateleira está sendo preparada.</b><p>Consulte a equipe para receber a lista atualizada desta categoria.</p><a class="btn" style="background:var(--forest);color:white;margin-top:10px" target="_blank" href="${waLink('Olá! Gostaria de consultar os produtos e preços desta categoria: '+activeCategory+'.')}">Consultar no WhatsApp</a></div>`;return}renderCatalogPage(el,list,storefrontLimit,p=>'<article class="product">'+productArtHtml(p)+favoriteButton(p,'favorite-on-card')+'<div class="product-body"><div class="product-meta">'+escapeHtml(p.country||'Empório Milão')+' · '+escapeHtml(p.category)+'</div><h3>'+escapeHtml(productDisplayName(p))+'</h3><p>'+escapeHtml(productDescription(p.descricao_curta||p.description))+'</p>'+wineVintageBadge(p)+productVolumeHtml(p)+productPriceHtml(p)+catalogDetailsButton(p)+'<button class="add" data-add="'+escapeHtml(p.id)+'">Adicionar à sacola +</button></div></article>',()=>{storefrontLimit+=catalogPageSize;renderProducts(true);});el.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>add(b.dataset.add))}
function waLink(msg){return 'https://wa.me/'+WA+'?text='+encodeURIComponent(msg)}
const maxOrderItemQuantity = 99;
function validOrderItemQuantity(quantity) {
 return Number.isInteger(quantity) && quantity >= 1 && quantity <= maxOrderItemQuantity;
}
function add(id, announce = true){
 const quantity = (cart[id] ?? 0) + 1;
 if(!validOrderItemQuantity(quantity)){toast('O limite é de '+maxOrderItemQuantity+' unidades por produto.');return;}
 cart[id]=quantity;
 saveCart();
 if(announce)toast('Produto adicionado à sua sacola.');
}
function cartProductArt(product){
 const symbol=storeIcon(productIcon(product.category));
 const image=product.image_url?'<img src="'+escapeHtml(product.image_url)+'" alt="'+escapeHtml(product.image_alt||product.name)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.parentElement.classList.add(\'image-failed\');this.remove()">':'';
 return '<div class="cart-product-art'+(image?' has-image':'')+'">'+image+symbol+'</div>';
}
function saveCart(sync=true){if(sync)cartRevision++;const key=cartOwnerId?'milao_cart_'+cartOwnerId:'milao_cart_guest';try{if(sync&&cartOwnerId)localStorage.setItem(cartDirtyKey(cartOwnerId),crypto.randomUUID());localStorage.setItem(key,JSON.stringify(cart));localStorage.setItem('milao_gift_kits_'+(cartOwnerId||'guest'),JSON.stringify(giftKits));}catch(e){}document.getElementById('cartCount').textContent=Object.values(cart).reduce((total,quantity)=>total+(validOrderItemQuantity(quantity)?quantity:0),0)+giftKits.length;renderCart();if(sync&&cartOwnerId){clearTimeout(cartSaveTimer);const owner=cartOwnerId;cartSaveTimer=setTimeout(async()=>{const ready=cartLoads;if(ready && !await ready.catch(()=>false))return;if(cartOwnerId===owner)await persistCart();},250);}}
function hasUnavailableCartItems(entries) {
 return entries.some(([id,quantity])=>!validOrderItemQuantity(quantity)||!products.some(p=>p.id===id));
}
function renderCart(){
 updateCheckoutRecovery();
 updateOrderFulfillment();
 const entries=Object.entries(cart);const el=document.getElementById('cartItems');
 if(!entries.length&&!giftKits.length){el.innerHTML='<div style="text-align:center;padding:50px 10px;color:#777"><div style="font-size:42px">'+storeIcon("bag")+'</div><b>Sua sacola está vazia.</b><p>Explore o catálogo e adicione seus favoritos.</p></div>';document.getElementById('cartTotal').textContent=brl(0);document.getElementById('checkoutTotal').textContent=brl(0);document.getElementById('continueCheckout').disabled=true;return;}
 document.getElementById('continueCheckout').disabled=hasUnavailableCartItems(entries);let total=0;
 el.innerHTML=entries.map(([id,n])=>{
  const p=products.find(x=>x.id===id);
  if(!p||!validOrderItemQuantity(n)){
   const name=p?.name||'Produto indisponível';
   const message=p?'Quantidade fora do limite para este produto.':'Este produto não está disponível para pedido.';
   return '<article class="cart-line"><div class="cart-product-info"><b>'+escapeHtml(name)+'</b><small>'+message+'</small></div><button type="button" data-remove-unavailable="'+escapeHtml(id)+'">Remover</button></article>';
  }
  const line=p.price*n;total+=line;return '<article class="cart-line">'+cartProductArt(p)+'<div class="cart-product-info"><b>'+escapeHtml(productDisplayName(p))+'</b><small>'+escapeHtml(p.category||'Produto')+(p.country?' · '+escapeHtml(p.country):'')+'</small>'+productVolumeHtml(p)+'<small class="cart-unit">'+brl(p.price)+' por unidade</small></div><div class="cart-line-price"><strong>'+brl(line)+'</strong><div class="qty"><button type="button" data-dec="'+escapeHtml(id)+'">−</button><span>'+n+'</span><button type="button" data-inc="'+escapeHtml(id)+'">+</button></div></div></article>';}).join('');
 el.insertAdjacentHTML('beforeend',giftKits.map(({id,quote:k})=>{
   total+=Number(k.price);
   return '<article class="cart-line cart-gift"><div class="cart-product-art">'+storeIcon('bag')+'</div><div class="cart-product-info"><b>'+escapeHtml(k.title)+'</b><small>'+escapeHtml(GIFT_OCCASION[k.occasion]||'Presente')+' · '+escapeHtml(k.items.map(item=>item.name).join(', '))+'</small><small>'+escapeHtml(k.method==='pickup'?pickupInstructions:'Entrega · '+k.date)+'</small><button class="product-details" type="button" data-edit-gift="'+escapeHtml(id)+'">Editar kit</button></div><div class="cart-line-price"><strong>'+brl(Number(k.price))+'</strong><button class="product-details" type="button" data-remove-gift="'+escapeHtml(id)+'">Remover</button></div></article>';
 }).join(''));
 el.querySelectorAll('[data-edit-gift]').forEach(b=>b.onclick=()=>runCatalogExperience('openGiftKit',giftKits.find(item=>item.id===b.dataset.editGift)));
 el.querySelectorAll('[data-remove-gift]').forEach(b=>b.onclick=()=>{giftKits=giftKits.filter(item=>item.id!==b.dataset.removeGift);saveCart();});
 document.getElementById('cartTotal').textContent=brl(total);document.getElementById('checkoutTotal').textContent=brl(total);
 el.querySelectorAll('[data-dec]').forEach(b=>b.onclick=()=>{cart[b.dataset.dec]--;if(cart[b.dataset.dec]<=0)delete cart[b.dataset.dec];saveCart();});el.querySelectorAll('[data-inc]').forEach(b=>b.onclick=()=>add(b.dataset.inc,false));
 el.querySelectorAll('[data-remove-unavailable]').forEach(b=>b.onclick=()=>{delete cart[b.dataset.removeUnavailable];saveCart();});
}
const orderMethod = document.getElementById('orderMethod');
const pickupInstructions = 'Retirada a combinar pelo WhatsApp';
const orderAddress = document.getElementById('deliveryAddress');
const paymentMethod = document.getElementById('paymentMethod');
function restoreCheckout(owner, profile) {
  const draft = readCheckoutDraft(sessionStorage,owner);
  const defaults = {orderMethod:'delivery',paymentMethod:'pix',orderNotes:'',
    customerPhone:profile?.phone ?? '',deliveryAddress:profile?.delivery_address ?? ''};
  for (const id of checkoutFields) {
    const field=document.getElementById(id);
    const value=draft?.[id];
    field.value=typeof value==='string' && (field.tagName!=='SELECT' || Array.from(field.options).some(option=>option.value===value))
      ? value : defaults[id];
  }
  updateOrderFulfillment();
}
function rememberCheckout() {
  const values=Object.fromEntries(checkoutFields.map(id=>[id,document.getElementById(id).value.slice(0,300)]));
  saveCheckoutDraft(sessionStorage,currentUser?.id,values);
}
for(const id of checkoutFields)document.getElementById(id).addEventListener('input',rememberCheckout);
const observationLabel = pickup => pickup ? 'Observação da retirada' : 'Observação da entrega';
function updateOrderFulfillment() {
 const hasProducts = products.some(product => cart[product.id] > 0);
 const pickup = hasProducts ? orderMethod.value === 'pickup' : giftKits.length > 0 && giftKits.every(kit=>kit.quote.method==='pickup');
 document.getElementById('orderMethod').closest('.cart-fulfillment').hidden = !hasProducts;
 orderAddress.hidden = !hasProducts || pickup;
 orderAddress.required = hasProducts && !pickup;
 document.querySelector('label[for="deliveryAddress"]').hidden = orderAddress.hidden;
 document.querySelector('label[for="orderNotes"]').textContent = observationLabel(pickup);
 document.getElementById('orderNotes').placeholder = pickup
   ? 'Opcional. Ex.: indicar quem fará a retirada' : 'Opcional. Ex.: indicar portaria ou ponto de referência';
 paymentMethod.querySelector('[value="cartao_entrega"]').textContent =
   pickup && hasProducts ? 'Cartão na retirada' : paymentLabels.cartao_entrega;
 document.getElementById('checkoutFulfillmentSummary').textContent = hasProducts
   ? (pickup ? pickupInstructions : 'Entrega no endereço informado')
   : 'Conforme as opções escolhidas nos kits.';
}
orderMethod.addEventListener('change',()=>{updateOrderFulfillment();rememberCheckout();});
paymentMethod.addEventListener('change',rememberCheckout);
function showCartStep(step) {
 const first = step === 1;
 document.getElementById('cartReviewStep').hidden = !first;
 document.getElementById('checkoutDetailsStep').hidden = first;
 updateOrderFulfillment();
 document.getElementById('cartProgressOne').classList.toggle('active', first);
 document.getElementById('cartProgressTwo').classList.toggle('active', !first);
}
function openCart(){document.getElementById('cartDrawer').classList.add('open');showCartStep(1);renderCart();if(catalogLoadedDay!==storeDay())loadProducts();}
function closeCart(){document.getElementById('cartDrawer').classList.remove('open');}
document.getElementById('openCart').onclick=openCart;document.getElementById('closeCart').onclick=closeCart;document.getElementById('closeShade').onclick=closeCart;
document.getElementById('continueCheckout').onclick=()=>{if(!giftKits.length&&!Object.keys(cart).length){toast('Adicione produtos antes de continuar.');return;}if(!currentUser){toast('Entre na sua conta para concluir o pedido.');document.getElementById('accountModal').classList.add('open');return;}showCartStep(2);};
document.getElementById('backToCart').onclick=()=>showCartStep(1);
function updateCheckoutRecovery(){
 document.getElementById('checkoutRecovery').hidden=!hasPendingCheckout(currentUser?.id);
}
const lookupCheckoutOrder=params=>supa.rpc('resolve_checkout_order',params);
window.addEventListener('storage',event=>{
 if(event.key?.startsWith('milao_checkout_operation_'))updateCheckoutRecovery();
});
document.getElementById('checkoutRecovery').onclick=async event=>{
 const buyerId=currentUser?.id, button=event.currentTarget;
 if(!buyerId||button.disabled||!hasPendingCheckout(buyerId)) return;
 if(!window.confirm('Vamos procurar o pedido anterior. Se ele não tiver sido registrado, esta tentativa será encerrada e você poderá fazer um novo pedido. Continuar?')) return;
 button.disabled=true;
 try {
   const orderId=await resolveCheckoutOperation(buyerId,lookupCheckoutOrder);
   if(currentUser?.id!==buyerId)return;
   if(orderId){
     toast('O pedido anterior está registrado. Confira em Meus pedidos antes de enviar outro.');
     await refreshCustomerOrders(buyerId);
   }else{
     toast('A tentativa anterior foi encerrada. Você pode registrar um novo pedido.');
   }
 }catch{
   if(currentUser?.id===buyerId)toast('Não foi possível confirmar a tentativa anterior. Tente resolver novamente antes de fazer outro pedido.');
 }finally{
   button.disabled=false;
   updateCheckoutRecovery();
 }
};
document.getElementById('checkout').onclick=async()=>{
 const entries=Object.entries(cart);const kits=structuredClone(giftKits.map(k=>k.quote));if(!entries.length&&!kits.length){toast('Adicione produtos antes de finalizar.');showCartStep(1);return;}if(!currentUser){toast('Entre na sua conta para registrar o pedido.');document.getElementById('accountModal').classList.add('open');return;}
 if(cartLoads || cartReadyOwner!==currentUser.id){toast('Aguarde a sincronização da sacola antes de finalizar.');return;}
 const pickup = entries.length ? orderMethod.value === 'pickup' : kits.every(kit=>kit.method==='pickup');
 const address = entries.length ? (pickup ? pickupInstructions : orderAddress.value.trim())
   : kits.every(k => k.method === 'pickup') ? pickupInstructions
   : kits.map(k => k.method === 'pickup' ? pickupInstructions : k.address).join(' | ').slice(0,300);
 const payment = paymentMethod.value;
 const orderNotes = document.getElementById('orderNotes');
 const notes = orderNotes.value.trim();
 if (entries.length && !pickup && !validDeliveryAddress(address)) {
   toast('Informe o endereço completo para entrega.');
   orderAddress.focus();
   return;
 }
 const name=currentProfile?.full_name||currentUser.user_metadata?.full_name||'';
 const phoneField=document.getElementById('customerPhone');
 const phone=normalizeWhatsApp(phoneField.value);
 if(!phone){toast(whatsappError);phoneField.focus();return;}
 if(!name){toast('Informe seu nome nas configurações da conta.');return;}
 phoneField.value=phone;
 rememberCheckout();
 const checkoutButton=document.getElementById('checkout');
 if(checkoutButton.disabled)return;
 checkoutButton.disabled=true;
 const buyerId=currentUser.id,quotedPrices=new Map(entries.map(([id])=>[id,products.find(product=>product.id===id)?.price]));
 const pendingWindow=window.open('about:blank','_blank'),items=entries.map(([id,n])=>({id,quantity:n}));
 const sameCart=()=>entries.length===Object.keys(cart).length&&entries.every(([id,n])=>cart[id]===n)
   &&JSON.stringify(kits)===JSON.stringify(giftKits.map(kit=>kit.quote));
 try {
 const orderId=await registerCheckoutOperation(buyerId,{
   p_customer_name:name,p_customer_phone:phone,p_delivery_address:address,p_payment_method:payment,
   p_items:items,p_notes:notes||null,p_kits:kits
 },{
   lookup: params=>{
     if(currentUser?.id!==buyerId)throw new CheckoutOperationError('A conta mudou durante a finalização.');
     return lookupCheckoutOrder(params);
   },
   confirmNew:()=>window.confirm('Já houve um pedido confirmado com estes mesmos dados. Deseja registrar um novo pedido?'),
   prepare:async()=>{
     if(!await loadProducts())throw new CheckoutOperationError('Não foi possível atualizar o catálogo. Tente novamente.');
     if(currentUser?.id!==buyerId)throw new CheckoutOperationError('A conta mudou durante a finalização.');
     if(!sameCart()||hasUnavailableCartItems(entries)
        ||entries.some(([id])=>products.find(product=>product.id===id)?.price!==quotedPrices.get(id))){
       showCartStep(1);
       throw new CheckoutOperationError('A disponibilidade, o preço ou a sacola mudou. Confira os itens para continuar.');
     }
   },
   send:params=>{
     if(currentUser?.id!==buyerId)return {error:{code:'42501'}};
     return supa.rpc('create_checkout_order',params);
   }
 });
 if(!orderId){pendingWindow?.close();return;}
 if(currentUser?.id!==buyerId){pendingWindow?.close();return;}
 if(sameCart()){clearCheckoutDraft(sessionStorage,buyerId);restoreCheckout(null,currentProfile);cart={};giftKits=[];saveCart();closeCart();}
 const {data:registered,error:readError}=await supa.from('orders')
   .select('id,customer_name,customer_phone,delivery_address,payment_method,notes,subtotal_amount,total_amount,gift_kits,order_items(product_name,quantity,unit_price,gift_kit_index)')
   .eq('id',orderId).eq('user_id',buyerId).single();
 if(currentUser?.id!==buyerId){pendingWindow?.close();return;}
 if(readError || !registered){pendingWindow?.close();toast('Pedido registrado. Consulte Meus pedidos. Não foi possível abrir o WhatsApp com os dados confirmados.');return;}
 const lines=registered.order_items.filter(item=>item.gift_kit_index==null).map(item=>
   '• '+item.quantity+'x '+item.product_name+' — '+brl(Number(item.unit_price)*item.quantity));
 for(const k of registered.gift_kits || []){
   const heading='Kit Presente · '+(GIFT_OCCASION[k.occasion]||k.occasion)+' — '+brl(Number(k.price));
   const delivery=k.method==='pickup'?pickupInstructions:'Entrega em '+k.address+' · data desejada '+k.date.split('-').reverse().join('/');
   lines.push([heading,'Itens: '+k.items.map(item=>item.name).join(', '),k.packaging_label||'Embalagem padrão do kit',delivery,'Cartão ('+k.style+'): '+(k.message||'Sem mensagem'),k.from?'De '+k.from:'',k.to?'Para '+k.to:''].filter(Boolean).join('\n'));
 }
 const fulfillment = entries.length
   ? (pickup ? pickupInstructions : 'Entrega\nEndereço: ' + registered.delivery_address)
   : 'Conforme indicado em cada kit';
 const paymentLabel = pickup && registered.payment_method === 'cartao_entrega' ? 'Cartão na retirada' : paymentLabels[registered.payment_method];
 const msg = ['Olá! Fiz um pedido pelo site do Empório Milão.', 'Pedido: ' + registered.id,
   'Cliente: ' + registered.customer_name, 'WhatsApp: ' + registered.customer_phone, 'Recebimento: ' + fulfillment,
   'Pagamento: ' + paymentLabel, observationLabel(pickup) + ': ' + (registered.notes || 'Nenhuma'), '',
   'Itens:', ...lines, '', 'Subtotal: ' + brl(Number(registered.subtotal_amount)), 'Total: ' + brl(Number(registered.total_amount)),
   'Por favor, confirmem a disponibilidade e o valor final.'].join('\n');
 toast('Pedido registrado. Envie a mensagem pelo WhatsApp para a equipe confirmar os detalhes.');const url=waLink(msg);if(pendingWindow)pendingWindow.location=url;else window.location.href=url;
 } catch (error) {
   pendingWindow?.close();
   if(currentUser?.id===buyerId)toast(error instanceof CheckoutOperationError
     ? error.message : 'Não foi possível confirmar a finalização. Confira Meus pedidos.');
 } finally { checkoutButton.disabled=false;updateCheckoutRecovery(); }
};
document.getElementById('catalogCountry').addEventListener('change', () => {
  syncCountryButtons();
  renderProducts();
});
document.getElementById('search').addEventListener('input',renderProducts);document.getElementById('sort').addEventListener('change',renderProducts);

let currentCollection=null;
const blackFridaySelection = new Set(["cardapio-julia-florista-tinto","cardapio-royal-salute-21-anos-the-signature-blend","cardapio-campari-aperitivo","cardapio-bottega-pistacchio-500-ml","cardapio-kit-norton-altura-malbec-com-decanter","cardapio-kit-santa-carolina-anniversary-com-decanter","cardapio-breez-cooler-galiotto-maca-verde","cardapio-breez-cooler-galiotto-pessego","cardapio-breez-cooler-galiotto-morango"]);
const collectionPrice = document.getElementById('collectionPrice');
const priceCeilings = new Set(Array.from(collectionPrice.options, option => option.value).filter(Boolean));
function collectionFromUrl(){
 const params=new URLSearchParams(location.search);
 if(!params.has('colecao'))return null;
 const category=params.get('colecao')||'Vinhos';
 const alcoholFree=isAlcoholFreeCollection(category);
 const style=params.get('estilo')||'';
 return {category:alcoholFree?ALCOHOL_FREE_COLLECTION:category,country:params.get('pais')||'',maxPrice:priceCeilings.has(params.get('preco'))?params.get('preco'):'',style:alcoholFree&&!ALCOHOL_FREE_WINES.includes(style)?'':style};
}
function collectionMatches(product,collection){
 const cat=(product.category||'').toLowerCase();
 const requested=collection.category.toLowerCase();
 if(requested==='seleção black friday')return blackFridaySelection.has(product.id);
 if(requested==='ofertas')return Number(product.oldPrice)>Number(product.price);
 if(requested==='promoções do dia')return isDailyPromotion(product);
 if(collection.country&&(product.country||'').toLowerCase()!==collection.country.toLowerCase())return false;
 const extraMatch=matchExtraCollection(product,collection.category);
 const wineMatch=matchWineCollection(product,collection.category);
 const legacyMatch=requested==='todos'||cat===requested||
  (requested==='destilados'&&['whiskys','licores','aperitivos','conhaque','cachaça','tequilas','gins'].includes(cat))||
  [product.name,product.description].some(value=>value?.toLowerCase().includes(requested));
 const categoryMatch=extraMatch??wineMatch??legacyMatch;
 if(isAlcoholFreeCollection(collection.category))return categoryMatch&&(!collection.style||product.category===collection.style);
 return categoryMatch&&(!collection.style||(matchWineCollection(product,collection.style)??true));
}
function openCollection(collection){
 currentCollection={category:collection.category||'Vinhos',country:collection.country||'',style:collection.style||'',maxPrice:collection.maxPrice||''};
 const params=new URLSearchParams();params.set('colecao',currentCollection.category);if(currentCollection.country)params.set('pais',currentCollection.country);if(currentCollection.style)params.set('estilo',currentCollection.style);if(currentCollection.country&&currentCollection.maxPrice)params.set('preco',currentCollection.maxPrice);
 history.pushState({collection:currentCollection},'',location.pathname+'?'+params.toString());
 renderCollection();if(searchKey(currentCollection.category)==='promocoes do dia')loadProducts();window.scrollTo({top:0,behavior:'smooth'});
}
function closeCollection(updateHistory=true){
 currentCollection=null;if(updateHistory)history.pushState({},'',location.pathname);
 document.getElementById('categoryPage').hidden=true;
 document.querySelectorAll('#top > .hero,#top > .manifesto,#top > section').forEach(el=>{if(el.id!=='categoryPage')el.hidden=false;});
}
function renderCollection(){
 if(!currentCollection)return;
 document.querySelectorAll('#top > .hero,#top > .manifesto,#top > section').forEach(el=>{if(el.id!=='categoryPage')el.hidden=true;});
 const page=document.getElementById('categoryPage');page.hidden=false;
 const c=currentCollection,parts=['Empório Milão',c.category];if(c.country)parts.push(c.country);if(c.style)parts.push(c.style);
 const title=c.country?((c.style==='Tintos'?'Vinhos tintos de ':c.style==='Brancos'?'Vinhos brancos de ':c.style==='Rosés'?'Vinhos rosés de ':'Vinhos de ')+c.country):(c.style?c.style+' · ':'')+c.category;
 document.getElementById('collectionCrumbs').textContent=parts.join(' / ');
 document.getElementById('collectionEyebrow').textContent=c.country?'Atlas de vinhos · '+c.country:'Coleção Empório Milão';
 document.getElementById('collectionTitle').textContent=title;
 document.getElementById('collectionDescription').textContent=c.category==='Vinhos premium'?'Vinhos selecionados com preço de tabela a partir de '+brl(PREMIUM_WINE_PRICE)+' e rótulos premium do catálogo.':c.category==='Seleção Black Friday'?'Seleção publicada no cardápio oficial do Empório Milão.':c.country?'Explore os rótulos desta origem. Filtre por estilo, compare preços e adicione à sua sacola.':'Uma página dedicada a '+c.category.toLowerCase()+', com produtos, preços e ofertas publicados pela loja.';
 document.getElementById('collectionSearch').value='';
 collectionPrice.hidden=!c.country;
 collectionPrice.value=c.country?c.maxPrice||'':'';
 const alcoholFree=isAlcoholFreeCollection(c.category);
 const styles=alcoholFree?['Todos os estilos',...ALCOHOL_FREE_WINES]:['Todos os estilos',...(c.country==='Portugal'?['Vinho do Porto']:[]),'Tintos','Brancos','Rosés','Espumantes','Premium'];
 document.getElementById('collectionStyles').innerHTML=(c.country||alcoholFree?styles:[]).map(s=>'<button type="button" class="collection-style '+((!c.style&&s==='Todos os estilos')||c.style===s?'active':'')+'" data-style="'+escapeHtml(s)+'">'+escapeHtml(s==='Todos os estilos'&&alcoholFree?'Todas as bebidas':s)+'</button>').join('');
 document.querySelectorAll('#collectionStyles [data-style]').forEach(b=>b.onclick=()=>openCollection({category:c.category,country:c.country,maxPrice:c.maxPrice,style:b.dataset.style==='Todos os estilos'?'':b.dataset.style}));
 renderCollectionProducts();
}
function renderCollectionProducts(append=false){
 if(append!==true)collectionLimit=catalogPageSize;
 const c=currentCollection;if(!c)return;
 const q=document.getElementById('collectionSearch').value.trim(),sort=document.getElementById('collectionSort').value;
 const maxPrice=c.country&&c.maxPrice?Number(c.maxPrice):Infinity;
 let list=products.filter(p=>collectionMatches(p,c)&&p.price<=maxPrice&&matchesCatalogSearch(p,q));
 if(sort==='low')list.sort((a,b)=>a.price-b.price);if(sort==='high')list.sort((a,b)=>b.price-a.price);if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name));
 const el=document.getElementById('collectionProducts');
 if(!list.length && c.category==='Promoções do dia'){el.innerHTML='<p class="collection-empty">'+(q?'Nenhuma oferta corresponde à busca.':'Nenhuma promoção publicada para hoje.')+'</p>';return;}
 if(!list.length&&(q||Number.isFinite(maxPrice))){el.textContent='Nenhum produto encontrado. Ajuste a busca ou os filtros.';return;}
 if(!list.length){el.innerHTML='<div class="collection-empty"><div class="empty-seal">M</div><div class="eyebrow">Seleção em preparação</div><h3>Estamos preparando esta prateleira.</h3><p>Ainda não há produtos publicados nesta coleção no catálogo online. Não exibimos rótulos, preços ou descontos estimados. Fale com nossa equipe para consultar a disponibilidade atual.</p><a class="btn primary" target="_blank" href="'+waLink('Olá! Gostaria de consultar produtos e preços da coleção '+[c.category,c.country,c.style].filter(Boolean).join(' · ')+'.')+'">Consultar a equipe</a></div>';return;}
 renderCatalogPage(el,list,collectionLimit,p=>'<article class="product">'+productArtHtml(p)+favoriteButton(p,'favorite-on-card')+'<div class="product-body"><div class="product-meta">'+escapeHtml(p.country||'Empório Milão')+' · '+escapeHtml(p.category)+'</div><h3>'+escapeHtml(productDisplayName(p))+'</h3><p>'+escapeHtml(productDescription(p.descricao_curta||p.description||'Produto selecionado pelo Empório Milão.'))+'</p>'+wineVintageBadge(p)+productVolumeHtml(p)+productPriceHtml(p)+catalogDetailsButton(p)+'<button class="add" data-add-collection="'+escapeHtml(p.id)+'">Adicionar à sacola +</button></div></article>',()=>{collectionLimit+=catalogPageSize;renderCollectionProducts(true);});
 el.querySelectorAll('[data-add-collection]').forEach(b=>b.onclick=()=>add(b.dataset.addCollection));
}
document.getElementById('collectionSearch').addEventListener('input',renderCollectionProducts);
document.getElementById('collectionSort').addEventListener('change',renderCollectionProducts);
collectionPrice.addEventListener('change',()=>{
 if(!currentCollection?.country)return;
 currentCollection.maxPrice=collectionPrice.value;
 const url=new URL(location.href);
 if(currentCollection.maxPrice)url.searchParams.set('preco',currentCollection.maxPrice);
 else url.searchParams.delete('preco');
 history.replaceState({collection:currentCollection},'',url);
 renderCollectionProducts();
});
document.getElementById('backHome').onclick=()=>closeCollection();
window.addEventListener('popstate',()=>{if(recoveryOpen)return;if(new URLSearchParams(location.search).get('admin')==='1'){openAdminPanel(true);}else if(new URLSearchParams(location.search).get('vendas')==='1'){openSalesPanel(true);}else if(document.body.classList.contains('admin-mode')){document.body.classList.remove('admin-mode','sales-mode');document.getElementById('adminPage').hidden=true;}const route=collectionFromUrl();if(route){currentCollection=route;renderCollection();}else closeCollection(false);});

const countryFlags = {
  'África do Sul':'za', 'Alemanha':'de', 'Argentina':'ar', 'Austrália':'au',
  'Bolívia':'bo', 'Brasil':'br', 'Chile':'cl', 'Coreia do Sul':'kr',
  'Escócia':'gb-sct', 'Espanha':'es', 'Estados Unidos':'us', 'França':'fr',
  'Hungria':'hu', 'Inglaterra':'gb-eng', 'Israel':'il', 'Itália':'it',
  'Japão':'jp', 'Líbano':'lb', 'Nova Zelândia':'nz', 'Peru':'pe',
  'Portugal':'pt', 'Uruguai':'uy', 'Áustria':'at', 'Grécia':'gr',
  'Geórgia':'ge', 'México':'mx', 'Canadá':'ca', 'Suíça':'ch'
};

function syncCountryButtons() {
  const selected = document.getElementById('catalogCountry').value;
  document.querySelectorAll('#countryList button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.value === selected));
  });
}

function renderCountries() {
  const origins = [...new Set(products.filter(isWine).map(product => product.country).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const list = document.getElementById('countryList');
  const select = document.getElementById('catalogCountry');
  list.replaceChildren(...['', ...origins].map(country => {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = country;
    const code = countryFlags[country];
    if (code) {
      const flag = document.createElement('img');
      flag.src = 'https://flagcdn.com/w40/' + code + '.png';
      flag.alt = '';
      flag.width = 22;
      flag.height = 15;
      flag.addEventListener('error', () => flag.remove(), { once: true });
      button.append(flag);
    }
    button.append(country || 'Todos os países');
    button.onclick = () => {
      select.value = country;
      select.dispatchEvent(new Event('change'));
    };
    return button;
  }));
  syncCountryButtons();
}

const signupConfirmation = setupSignupConfirmation({ auth: supa.auth, policy: emailPolicy, callback: signupReturn, recovery: recoveryReturn });
const signupFeedback = new Map(['registerForm', 'modalRegisterForm'].map(id => [
  id, bindEmailFeedback(document.getElementById(id), emailPolicy, 'signup'),
]));
const signupPendingMessage = 'Se for possível concluir o cadastro, você receberá as instruções por e-mail. Confira também o spam.';

async function handleRegistration(event, fields) {
  event.preventDefault();
  const form = event.currentTarget;
  const name = document.getElementById(fields.name).value.trim();
  const email = document.getElementById(fields.email).value.trim().toLowerCase();
  const password = document.getElementById(fields.password).value;
  if (name.length < 2) { toast('Informe seu nome completo.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Informe um e-mail válido.'); return; }
  if (!isStrongPassword(password)) {
    toast('Use pelo menos 8 caracteres, com maiúscula, minúscula, número e símbolo.');
    return;
  }
  const response = await signupFeedback.get(form.id)(async () => {
    const captchaToken = await requestCaptcha(form, 'signup');
    const { data, error } = await supa.auth.signUp({
      email, password, options: { data: { full_name: name }, emailRedirectTo: location.origin, captchaToken },
    });
    if (['user_already_exists', 'email_exists'].includes(error?.code)) return { kind: 'ok', message: signupPendingMessage };
    if (error) {
      if (error.code === 'weak_password') return { kind: 'error', message: 'A senha foi recusada. Escolha outra e tente novamente.' };
      return { kind: emailErrorKind(error) };
    }
    return { kind: 'ok', signedIn: Boolean(data?.session), message: data?.session
      ? 'Conta criada. Você já está conectado.' : signupPendingMessage };
  }, 'Não foi possível iniciar o cadastro. Confira os dados e tente novamente.');
  if (response.kind !== 'ok') return;
  form.reset();
  if (response.signedIn) {
    toast('Conta criada. Você já está conectado.');
    document.getElementById('accountModal').classList.remove('open');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await refreshAuth();
  } else {
    signupConfirmation.start(email);
  }
}
document.getElementById('registerForm').onsubmit=e=>handleRegistration(e,{name:'fullName',email:'email',password:'registerPassword'});
document.getElementById('modalRegisterForm').onsubmit=e=>handleRegistration(e,{name:'modalFullName',email:'modalEmail',password:'modalRegisterPassword'});
document.getElementById('loginForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  if (button.disabled) return;
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  if (!email || !password) {
    toast('Informe e-mail e senha.');
    return;
  }

  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Entrando…';
  form.setAttribute('aria-busy', 'true');
  const modal = document.getElementById('accountModal');
  try {
    const captchaToken = await requestCaptcha(form, 'login');
    const { error } = await supa.auth.signInWithPassword({ email, password, options: { captchaToken } });
    if (error) {
      const message = String(error.message || '').toLowerCase();
      toast(captchaErrorMessage(error) || (
        error.status === 429 ? 'Muitas tentativas. Aguarde antes de tentar novamente.'
        : message.includes('email not confirmed') ? 'Este e-mail ainda não foi confirmado. Verifique sua caixa de entrada.'
        : message.includes('invalid login credentials') ? 'E-mail ou senha incorretos. Se acabou de cadastrar, talvez seja necessário confirmar o e-mail.'
        : 'Não foi possível entrar. Verifique a conexão e tente novamente.'
      ));
      return;
    }

    form.reset();
    if (await refreshAuth()) await finishLogin();
  } catch (error) {
    toast(captchaErrorMessage(error) || 'Não foi possível concluir o acesso. Verifique a conexão e tente novamente.');
  } finally {
    button.disabled = false;
    button.textContent = label;
    form.removeAttribute('aria-busy');
  }
};
async function finishLogin() {
  toast('Login realizado com sucesso.');
  document.getElementById('accountModal').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const params = new URLSearchParams(location.search);
  if (params.get('vendas') === '1') await openSalesPanel(true);
  else if (params.get('admin') === '1') await openAdminPanel(true);
}

const requestReset = document.getElementById('forgotPasswordForm');
const resetPassword = document.getElementById('setNewPasswordForm');
const sendRecoveryEmail = bindEmailFeedback(requestReset, emailPolicy, 'recovery');
const savePasswordButton = resetPassword.querySelector('[type="submit"]');
const recoveryStatus = document.getElementById('accountStatus');
const recoveryTitle = document.querySelector('#accountModal h2');
const loginForm = document.getElementById('loginForm');
const confirmRecoveryStep = document.getElementById('confirmRecoveryStep');
const confirmRecoveryButton = document.getElementById('confirmRecoveryLink');
let recoveryAuth = null;

function showRecoveryView(title, message) {
  document.getElementById('accountModal').classList.add('open');
  document.getElementById('accountRegister').style.display = 'none';
  document.getElementById('accountSigned').style.display = 'none';
  loginForm.hidden = true;
  recoveryTitle.textContent = title;
  recoveryStatus.textContent = message;
}

function clearRecoveryConfirmation() {
  confirmRecoveryStep.hidden = true;
  confirmRecoveryButton.onclick = null;
}

function restoreLoginView() {
  clearRecoveryConfirmation();
  loginForm.hidden = false;
  recoveryTitle.textContent = 'Login';
}

function openResetRequest(message) {
  clearRecoveryConfirmation();
  if (recoveryOpen) showRecoveryView('Recuperar senha', message);
  else document.getElementById('accountModal').classList.add('open');
  document.getElementById('accountLogin').style.display = 'block';
  document.getElementById('forgotPasswordOpen').hidden = true;
  requestReset.hidden = false;
  if (message) recoveryStatus.textContent = message;
}

async function openNewPasswordForm(auth) {
  recoveryAuth = auth;
  clearRecoveryConfirmation();
  const assurance = await readAssurance(auth);
  if (recoveryAuth !== auth) return;
  if (assurance.state === 'signed-out') {
    mfaChallenge.close(auth);
    recoveryAuth = null;
    showRecoveryFailure();
    return;
  }
  if (assurance.state !== 'ready') {
    resetPassword.hidden = true;
    mfaChallenge.show({
      auth,
      userId: assurance.userId,
      retry: () => openNewPasswordForm(auth),
      verified: () => openNewPasswordForm(auth),
      cancel: closeRecovery,
    });
    return;
  }
  mfaChallenge.close(auth);
  showRecoveryView('Definir nova senha', 'E-mail verificado. Defina sua nova senha.');
  resetPassword.hidden = false;
  document.getElementById('recoveryNewPassword').focus();
}

function showRecoveryFailure(code) {
  if (['otp_expired', 'flow_state_expired', 'flow_state_not_found'].includes(code)) {
    openResetRequest('O link expirou ou já foi utilizado. Solicite um novo link.');
  } else if (['pkce_code_verifier_not_found', 'bad_code_verifier'].includes(code)) {
    openResetRequest('Abra o link no mesmo navegador em que pediu a recuperação ou solicite um novo.');
  } else {
    openResetRequest('Não foi possível validar este link. Solicite um novo link de recuperação.');
  }
}

function awaitRecoveryConfirmation(tokenHash) {
  // Opening the page does not consume the token. Email security scanners
  // can preview a link, but verification requires a separate user action.
  showRecoveryView('Recuperar senha', 'Confirme para continuar. Não será necessário informar seu e-mail novamente se o link for válido.');
  confirmRecoveryStep.hidden = false;
  confirmRecoveryButton.onclick = async () => {
    if (recoveryStarting || !tokenHash) return;
    recoveryStarting = true;
    confirmRecoveryButton.disabled = true;
    const credential = tokenHash;
    tokenHash = null;
    try {
      const auth = getRecoveryClient();
      const { data, error } = await auth.verifyOtp({ token_hash: credential, type: 'recovery' });
      if (!error && data?.session?.user?.id) await openNewPasswordForm(auth);
      else showRecoveryFailure(error?.code);
    } catch {
      showRecoveryFailure();
    } finally {
      recoveryStarting = false;
      confirmRecoveryButton.disabled = false;
    }
  };
}

document.getElementById('forgotPasswordOpen').onclick = () => {
  document.getElementById('forgotEmail').value = document.getElementById('loginEmail').value.trim();
  openResetRequest();
};
document.getElementById('cancelPasswordRecovery').onclick = () => {
  requestReset.hidden = true;
  document.getElementById('forgotPasswordOpen').hidden = false;
  if (recoveryOpen) {
    recoveryOpen = false;
    restoreLoginView();
    refreshAuth().catch(() => {});
  }
};
requestReset.onsubmit = async event => {
  event.preventDefault();
  const email = document.getElementById('forgotEmail').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    toast('Informe um e-mail válido.');
    return;
  }
  await sendRecoveryEmail(async () => {
    const captchaToken = await requestCaptcha(requestReset, 'recover');
    const { error } = await getRecoveryClient().resetPasswordForEmail(email, { redirectTo: recoveryUrl.href, captchaToken });
    if (error && error.code !== 'user_not_found') return { kind: emailErrorKind(error) };
    return { kind: 'ok', message: 'Se for possível recuperar a conta, você receberá um link. Confira também o spam.' };
  }, 'Não foi possível solicitar o link de recuperação. Tente novamente mais tarde.');
};

async function closeRecovery() {
  const auth = recoveryAuth;
  recoveryAuth = null;
  mfaChallenge.close(auth);
  resetPassword.reset();
  resetPassword.hidden = true;
  requestReset.hidden = true;
  document.getElementById('forgotPasswordOpen').hidden = false;
  restoreLoginView();
  if (auth) {
    try { await auth.signOut({ scope: 'local' }); } catch { /* Best effort. */ }
  }
  recoveryOpen = false;
  await refreshAuth();
}

resetPassword.onsubmit = async event => {
  event.preventDefault();
  if (!recoveryAuth || savePasswordButton.disabled) return;
  const password = document.getElementById('recoveryNewPassword').value;
  const confirm = document.getElementById('recoveryConfirmPassword').value;
  if (!isStrongPassword(password) || new TextEncoder().encode(password).length > 72) {
    toast('Use 8 ou mais caracteres, até 72 bytes, com maiúscula, minúscula, número e símbolo.');
    return;
  }
  if (password !== confirm) {
    toast('As senhas não coincidem.');
    return;
  }
  savePasswordButton.disabled = true;
  try {
    const { error } = await recoveryAuth.updateUser({ password });
    if (error) {
      if (error.code === 'insufficient_aal') await openNewPasswordForm(recoveryAuth);
      else if (error.code === 'same_password') toast('Escolha uma senha diferente da anterior.');
      else if (error.code === 'weak_password') toast('A senha foi recusada. Escolha outra e tente novamente.');
      else toast('Não foi possível atualizar a senha. Tente novamente ou solicite outro link.');
      return;
    }
    await closeRecovery().catch(() => {});
    if (!currentUser) recoveryStatus.textContent = 'Senha redefinida. Entre usando a nova senha.';
    toast('Senha redefinida. Use a nova senha no próximo acesso.');
  } catch {
    toast('Não foi possível atualizar a senha agora. Tente novamente.');
  } finally {
    savePasswordButton.disabled = false;
  }
};

document.getElementById('logoutBtn').onclick=async()=>{const {error}=await supa.auth.signOut({scope:'local'});if(error){toast(error.message);return;}if(document.body.classList.contains('sales-mode'))closeAdminPage();toast('Você saiu da sua conta nesta tela.');await refreshAuth();};
function refreshVisibleCustomerOrders(){
  if(!document.hidden && currentUser && document.getElementById('accountModal').classList.contains('open')){
    void refreshCustomerOrders(currentUser.id).catch(()=>{});
  }
}
setInterval(refreshVisibleCustomerOrders,20_000);
document.addEventListener('visibilitychange',refreshVisibleCustomerOrders);
document.getElementById('accountBtn').onclick=async()=>{
  await refreshAuth();
  if (mfaChallenge.isOpen() || mfaEnrollmentUserId || signupConfirmation.showIfPending()) return;
  document.getElementById('accountModal').classList.add('open');
};
const menuToggle=document.getElementById('mobileMenuToggle');
menuToggle.onclick=()=>{const links=document.getElementById('siteLinks');const open=links.classList.toggle('open');menuToggle.setAttribute('aria-expanded',String(open));menuToggle.textContent=open?'Fechar':'Menu';};
document.querySelectorAll('#siteLinks a').forEach(link=>link.addEventListener('click',()=>{if(currentCollection)closeCollection();document.getElementById('siteLinks').classList.remove('open');menuToggle.setAttribute('aria-expanded','false');menuToggle.textContent='Menu';}));
document.querySelector('.logo').addEventListener('click',e=>{if(currentCollection){e.preventDefault();closeCollection();window.scrollTo({top:0,behavior:'smooth'});}});
function dismissAccountModal() {
  if (recoveryStarting || savePasswordButton.disabled || mfaChallenge.isOpen() || mfaEnrollmentUserId) return;
  mfaSettings.close();
  document.getElementById('accountModal').classList.remove('open');
  if (recoveryOpen) closeRecovery().catch(() => {});
}
document.getElementById('closeModal').onclick = dismissAccountModal;
document.getElementById('accountModal').onclick = event => {
  if (event.target.id === 'accountModal') dismissAccountModal();
};

function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function slugify(v){return String(v||'produto').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,50)||'produto';}
async function loadStoreSettings(){
 const {data,error}=await supa.from('store_settings').select('store_name,announcement,whatsapp,opening_hours').eq('id',true).maybeSingle();
 if(error||!data)return; WA=data.whatsapp||WA;
 document.getElementById('announcementBar').textContent=data.announcement||'Empório Milão · Goiânia, GO';
 document.title=(data.store_name||'Empório Milão')+' — Curadoria para bons momentos';
 const hours=document.getElementById('hoursList');if(hours&&data.opening_hours){hours.innerHTML=data.opening_hours.split('|').map(line=>{const i=line.indexOf(':');return i>0?'<div class="hours-row"><span>'+escapeHtml(line.slice(0,i).trim())+'</span><b>'+escapeHtml(line.slice(i+1).trim())+'</b></div>':'<div class="hours-row">'+escapeHtml(line.trim())+'</div>';}).join('');}
}
function closeAdminPage(){
 stopAdminRefresh();
 document.getElementById('adminContent').replaceChildren();
 document.body.classList.remove('admin-mode','sales-mode');document.getElementById('adminPage').hidden=true;document.getElementById('adminRefresh').style.display='';const salesTitle=document.querySelector('.admin-title-row h1'),salesSubtitle=document.querySelector('.admin-title-row p');if(salesTitle)salesTitle.textContent='Painel administrativo';if(salesSubtitle)salesSubtitle.textContent='Visão financeira, pedidos e pagamentos.';
 const p=new URLSearchParams(location.search);p.delete('admin');p.delete('vendas');history.pushState({},'',location.pathname+(p.toString()?'?'+p.toString():'')+location.hash);
}
let adminPanelOpening;

function openAdminPanel(fromRoute = false, verifiedSession) {
 if (recoveryOpen || isAdminDashboardOpen()) return;
 if (!fromRoute && new URLSearchParams(location.search).get('admin') !== '1') {
   const params = new URLSearchParams(location.search);
   params.delete('vendas');
   params.set('admin', '1');
   history.pushState({admin:true}, '', location.pathname + '?' + params + location.hash);
 }
 if (!adminPanelOpening) {
   adminPanelOpening = showAdminPanel(verifiedSession).catch(() => {
     toast('Não foi possível abrir o painel administrativo. Verifique a conexão e tente novamente.');
   }).finally(() => {
     adminPanelOpening = null;
   });
 }
 return adminPanelOpening;
}

async function showAdminPanel(verifiedSession) {
 const session = verifiedSession === undefined ? await refreshAuth() : verifiedSession;
 if (recoveryOpen || new URLSearchParams(location.search).get('admin') !== '1') return;
 if (mfaChallenge.isOpen() || mfaEnrollmentUserId) return;
 if (!session?.user) {
   document.getElementById('accountModal').classList.add('open');
   toast('Entre com a conta administrativa para continuar.');
   return;
 }
 const {data:allowed,error} = await supa.rpc('is_admin');
 if (recoveryOpen || mfaChallenge.isOpen() || mfaEnrollmentUserId || currentUser?.id !== session.user.id
   || new URLSearchParams(location.search).get('admin') !== '1') return;
 if (error || allowed !== true) {
   toast(error ? 'Não foi possível validar o acesso.' : 'Esta conta não possui permissão administrativa.');
   return;
 }
 isAdmin = true;
 stopAdminRefresh();
 document.getElementById('accountModal').classList.remove('open');
 document.body.classList.remove('sales-mode');
 document.body.classList.add('admin-mode');
 document.getElementById('adminPage').hidden = false;
 document.getElementById('adminRefresh').style.display = '';
 document.querySelector('.admin-title-row h1').textContent = 'Painel administrativo';
 document.querySelector('.admin-title-row p').textContent = 'Visão financeira, pedidos e pagamentos.';
 document.getElementById('adminIdentity').textContent = session.user.email || 'Administrador';
 document.getElementById('adminPage').scrollIntoView({
   behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
   block: 'start'
 });
 await loadAdminDashboard();
}

let salesPanelOpening;

function openSalesPanel(fromRoute=false, verifiedSession){
 if(recoveryOpen || document.body.classList.contains('sales-mode'))return;
 if (!salesPanelOpening) {
   salesPanelOpening = showSalesPanel(fromRoute, verifiedSession).finally(() => {
     salesPanelOpening = null;
   });
 }
 return salesPanelOpening;
}

async function showSalesPanel(fromRoute, verifiedSession){
 const session = verifiedSession === undefined ? await refreshAuth() : verifiedSession;
 if(mfaChallenge.isOpen() || mfaEnrollmentUserId)return;
 if(!session?.user){document.getElementById('accountModal').classList.add('open');toast('Entre com o e-mail autorizado pela administração para lançar vendas.');return;}
 const {data:sellerName,error}=await supa.rpc('current_sales_staff');
 if(recoveryOpen || mfaChallenge.isOpen() || mfaEnrollmentUserId || currentUser?.id!==session.user.id)return;
 if(fromRoute && new URLSearchParams(location.search).get('vendas')!=='1')return;
 if(error||typeof sellerName!=='string'||!sellerName.trim()){toast('Este e-mail não possui acesso ao lançamento de vendas. Solicite liberação ao administrador.');return;}
 document.getElementById('accountModal').classList.remove('open');
 stopAdminRefresh();
 document.body.classList.add('admin-mode','sales-mode');document.getElementById('adminPage').hidden=false;
 const salesTitle=document.querySelector('.admin-title-row h1'),salesSubtitle=document.querySelector('.admin-title-row p');if(salesTitle)salesTitle.textContent='Central de atendimento';if(salesSubtitle)salesSubtitle.textContent='Consulte produtos, monte orçamentos e registre pedidos diretamente no financeiro da loja.';document.getElementById('adminRefresh').style.display='none';
 document.getElementById('adminIdentity').textContent=sellerName;
 document.getElementById('adminContent').innerHTML='<p>Preparando o lançamento de vendas...</p>';
 if(!fromRoute){const p=new URLSearchParams(location.search);p.delete('admin');p.set('vendas','1');history.pushState({sales:true,salesFromAccount:!dedicatedSalesSession},'',location.pathname+'?'+p.toString());}
 await renderSalesWorkspace(sellerName);
}
async function renderSalesWorkspace(sellerName){
 const root=document.getElementById('adminContent');
 const request=++salesWorkspaceRequest;
 const receiptSellerId=currentUser?.id;
 const productsRes=await supa.from('products').select('id,name,category,price,promotion_day,promotion_price,categoria_kit').eq('active',true).order('name');
 if(request!==salesWorkspaceRequest||!document.body.classList.contains('sales-mode')||currentUser?.id!==receiptSellerId)return;
 if(productsRes.error){root.innerHTML='<div class="admin-empty">Não foi possível carregar os produtos. '+escapeHtml(productsRes.error.message)+'</div>';return;}
 const day=storeDay();
 const itemsCatalog=(productsRes.data||[]).filter(p=>p.categoria_kit!=='embalagem').map(p=>({...p,price:catalogPrice(p,day)}));
 if(!itemsCatalog.length){root.innerHTML='<div class="admin-empty">Publique produtos antes de lançar vendas.</div>';return;}
 let lines=[];
 let selectedLine = null;
 let receiptOrderId = null;
 root.innerHTML = `
   <form id="assistedSaleForm" class="sale-desk admin-form">
     <div class="sale-session"><p>Atendente <strong>${escapeHtml(sellerName)}</strong></p></div>
     <div class="sale-console">
       <section class="sale-ticket" aria-label="Lançamento de produtos">
         <div class="sale-entry">
           <label>Produto<input id="saleProductSearch" type="search" placeholder="Buscar nome ou código"></label>
           <label>Quantidade<input id="saleQty" type="number" min="1" max="${maxOrderItemQuantity}" step="1" value="1"></label>
           <label>Valor unitário (R$)<input id="saleUnitPrice" type="number" readonly></label>
           <button type="button" id="saleAddItem">Adicionar</button>
           <select id="saleProduct" aria-label="Resultados do catálogo" size="5">${itemsCatalog.map(p=>'<option value="'+escapeHtml(p.id)+'" data-price="'+Number(p.price)+'">'+escapeHtml(p.name)+'</option>').join('')}</select>
         </div>
         <h2>Venda em transação</h2>
         <div id="saleLines" class="admin-table-wrap"></div>
       </section>
       <aside class="sale-summary" aria-label="Resumo da venda">
         <div class="sale-display"><div id="saleCount"></div><h2>Valor total</h2>
           <strong id="saleGrandTotal" aria-live="polite"></strong></div>
         <div id="saleTotals"></div>
         <button type="button" class="admin-primary sale-next" id="saleNext">Avançar para pagamento</button>
         <div class="sale-brand"><img class="emporio-brand-image" src="/src/images/emporio-milao-logo.svg" width="1000" height="314" alt="Empório Milão"></div>
       </aside>
       <nav class="sale-commands" aria-label="Comandos da venda">
         <button type="button" data-sale-focus="saleProductSearch"><kbd>F2</kbd> Produto</button>
         <button type="button" data-sale-focus="saleQty"><kbd>F4</kbd> Quantidade</button>
         <button type="button" data-sale-key="F6"><kbd>F6</kbd> Excluir produto</button>
         <button type="button" data-sale-key="F7"><kbd>F7</kbd> Retirar quantidade</button>
         <button type="button" data-sale-focus="saleCustomer"><kbd>F8</kbd> Fechar venda</button>
         <button type="button" id="salePrint" aria-keyshortcuts="F9" disabled><kbd>F9</kbd> Imprimir cupom</button>
         <button type="button" data-sale-key="F10"><kbd>F10</kbd> Pedidos e cupons</button>
         <button type="button" data-sale-key="F3"><kbd>F3</kbd> Cancelar compra</button>
       </nav>
     </div>
     <section id="saleCheckout" class="admin-section sale-checkout" hidden>
       <fieldset id="saleCheckoutFields" disabled>
       <h2>Fechamento da venda</h2>
       <div class="admin-form-grid"><label>Nome do cliente<input id="saleCustomer" required minlength="2" maxlength="120" placeholder="Nome completo"></label>
       <label>WhatsApp do cliente<input id="salePhone" required type="tel" placeholder="(62) 99999-9999"></label>
       <label>Endereço de entrega ou retirada<input id="saleAddress" required minlength="8" maxlength="300" placeholder="Endereço completo ou identificação da retirada"></label>
       <label>Forma de pagamento<select id="salePayment" required><option value="">Selecione no fechamento</option><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="cartao_entrega">Cartão na entrega</option></select></label>
       <label>Confirmação do pagamento<select id="salePaymentStatus"><option value="pending">Pendente — ainda não recebido</option><option value="paid">Pago — recebido e conferido</option></select></label></div>
       <h3>Descontos e observações</h3>
       <p>Desconto opcional em reais ou percentual. Acima de 3% do subtotal, informe a senha de autorização.</p>
       <div class="admin-form-grid">
       <label>Tipo de desconto<select id="saleDiscountMode"><option value="">Sem desconto</option><option value="percent">Percentual (%)</option><option value="amount">Valor fixo (R$)</option></select></label>
       <label id="saleDiscountValueLabel" hidden>Valor do desconto<input id="saleDiscountValue" type="number" min="0.01" step="0.01" disabled></label>
       <label id="saleDiscountPinLabel" hidden>Senha de autorização<input id="saleDiscountPin" type="password" maxlength="72" autocomplete="off" disabled></label>
       <label>Observações<input id="saleNotes" maxlength="300" placeholder="Detalhes de entrega, negociação..."></label></div>
       <button class="admin-primary" type="submit">Registrar pedido</button>
       </fieldset>
     </section>
   </form>
   <section class="admin-section"><h2 id="saleHistory" tabindex="-1">Meus pedidos e cupons recentes</h2><div id="mySalesList">Carregando vendas...</div></section>`;
 const productSelect=document.getElementById('saleProduct'),priceInput=document.getElementById('saleUnitPrice');
 const checkoutSection=document.getElementById('saleCheckout');
 const checkoutFields=document.getElementById('saleCheckoutFields');
 const nextButton=document.getElementById('saleNext');
 const discountMode=document.getElementById('saleDiscountMode');
 const discountValue=document.getElementById('saleDiscountValue');
 const pin=document.getElementById('saleDiscountPin');
 const saleSearch=document.getElementById('saleProductSearch');saleSearch.addEventListener('input',()=>{const q=searchKey(saleSearch.value),selected=productSelect.value,filtered=itemsCatalog.filter(p=>searchKey(p.name+' '+p.category+' '+p.id).includes(q));productSelect.innerHTML=filtered.map(p=>'<option value="'+escapeHtml(p.id)+'" data-price="'+Number(p.price)+'">'+escapeHtml(p.name)+' · '+brl(Number(p.price))+'</option>').join('');productSelect.selectedIndex=filtered.findIndex(p=>p.id===selected);if(productSelect.selectedIndex<0&&filtered.length)productSelect.selectedIndex=0;document.getElementById('saleAddItem').disabled=!filtered.length;setDefaultPrice();});
 const setDefaultPrice=()=>{const opt=productSelect.selectedOptions[0];priceInput.value=Number(opt?.dataset.price||0).toFixed(2);};
 saleSearch.dispatchEvent(new Event('input'));
 productSelect.onchange=setDefaultPrice;
 const totals=()=>{
  const subtotal=lines.reduce((sum,line)=>sum+Math.round(line.listPrice*100)*line.quantity,0);
  const value=Number(discountValue.value)||0;
  const amount=discountMode.value==='amount'?value:0;
  const percent=discountMode.value==='percent'?value:0;
  const cents=amount?Math.round(amount*100):Math.round(subtotal*percent/100);
  return {subtotal,cents,amount,percent,needsPin:cents>Math.round(subtotal*.03)};
 };

 const renderLines=()=>{
  const el=document.getElementById('saleLines');
  if (!lines.includes(selectedLine)) selectedLine = lines.at(-1) || null;

  const discount=totals(),subtotal=discount.subtotal/100,total=(discount.subtotal-discount.cents)/100;
  const enabled=Boolean(discountMode.value);
  discountValue.disabled=!enabled;discountValue.required=enabled;
  discountValue.max=discountMode.value==='percent'?'100':subtotal.toFixed(2);
  document.getElementById('saleDiscountValueLabel').hidden=!enabled;
  pin.disabled=!discount.needsPin;pin.required=discount.needsPin;
  document.getElementById('saleDiscountPinLabel').hidden=!discount.needsPin;
  if(!discount.needsPin)pin.value='';
  el.innerHTML = `<table class="admin-table"><thead><tr>
    <th>Seq.</th><th>Código</th><th>Descrição</th><th>Und.</th><th>Qtde.</th><th>V. unit.</th><th>Total</th><th>Ação</th>
    </tr></thead><tbody>${lines.map((line, index) => `<tr>
      <td><label class="sale-line-choice"><input type="radio" name="saleLine" value="${index}" ${line === selectedLine ? 'checked' : ''} aria-label="Selecionar ${escapeHtml(line.name)}">${index+1}</label></td><td class="sale-code" title="${escapeHtml(line.id)}">${escapeHtml(line.id)}</td>
      <td>${escapeHtml(line.name)}</td><td>UN</td><td>${line.quantity}</td>
      <td>${brl(line.unitPrice)}</td><td>${brl(line.unitPrice*line.quantity)}</td>
      <td><button type="button" data-remove-sale-line="${index}" aria-label="Remover ${escapeHtml(line.name)}">Remover</button></td>
    </tr>`).join('')}</tbody></table>`;
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  nextButton.disabled=!units;
  if(!units){checkoutSection.hidden=true;checkoutFields.disabled=true;}
  el.onchange = event => {
    if (event.target.name === 'saleLine') selectedLine = lines[Number(event.target.value)];
  };
  document.getElementById('saleCount').textContent = 'Itens: ' + lines.length + '  /  Quantidade: ' + units;
  document.getElementById('saleGrandTotal').textContent = brl(Math.max(0,total));
  document.getElementById('saleTotals').innerHTML = '<p>Subtotal <b>'+brl(subtotal)+'</b></p><p>Descontos <b>'+brl(lines.length ? discount.cents/100 : 0)+'</b></p>';
  el.querySelectorAll('[data-remove-sale-line]').forEach(b=>b.onclick=()=>{lines.splice(Number(b.dataset.removeSaleLine),1);renderLines();});
 };
 document.getElementById('saleAddItem').onclick=()=>{
  const id=productSelect.value,p=itemsCatalog.find(x=>x.id===id),quantity=Number(document.getElementById('saleQty').value),unitPrice=Number(priceInput.value);
  if(!p||!validOrderItemQuantity(quantity)||!Number.isFinite(unitPrice)||unitPrice<=0||unitPrice>Number(p.price)){toast('Confira a quantidade e o preço negociado. O preço não pode superar o preço cadastrado.');return;}
  const found=lines.find(x=>x.id===id);
   const already=found?.quantity||0;
  if(already+quantity>maxOrderItemQuantity||(!found&&lines.length>=60)){toast('Limite de 60 produtos e '+maxOrderItemQuantity+' unidades por produto.');return;}
  if(found){if(found.unitPrice!==unitPrice){toast('Este produto já está na venda com outro preço unitário. Remova a linha anterior para alterar o preço.');return;}found.quantity+=quantity;}else lines.push({id,name:p.name,quantity,unitPrice,listPrice:Number(p.price)});
  selectedLine = found || lines.at(-1);
  renderLines();
 };
 discountMode.onchange=()=>{discountValue.value='';renderLines();};
 discountValue.oninput=renderLines;
 document.getElementById('assistedSaleForm').onsubmit=async e=>{
  e.preventDefault();
  if(checkoutSection.hidden||!lines.length){toast('Adicione produtos e avance para o pagamento.');return;}
  const discount=totals();
  if(discount.cents>discount.subtotal){toast('O desconto não pode superar o subtotal.');return;}
  const saleForm=e.currentTarget,button=saleForm.querySelector('button[type=submit]');
  if(button.disabled||currentUser?.id!==receiptSellerId)return;
  saleForm.inert=true;button.disabled=true;button.textContent='Registrando venda...';
  let outcome;
  try {
    outcome=await registerSaleOperation(receiptSellerId,{
      p_assistant_name:null,
      p_customer_name:document.getElementById('saleCustomer').value.trim(),
      p_customer_phone:document.getElementById('salePhone').value.trim(),
      p_delivery_address:document.getElementById('saleAddress').value.trim(),
      p_payment_method:document.getElementById('salePayment').value,
      p_payment_status:document.getElementById('salePaymentStatus').value,
      p_store_id:null,
      p_items:lines.map(x=>({id:x.id,quantity:x.quantity})),
      p_order_discount:discount.amount,
      p_discount_percent:discount.percent,
      p_discount_pin:discount.needsPin?pin.value:null,
      p_notes:document.getElementById('saleNotes').value.trim()||null
    }, payload => {
      if(!saleForm.isConnected||currentUser?.id!==receiptSellerId)return {status:401};
      return supa.rpc('create_assisted_sale_for_assistant',payload);
    }, () => window.confirm('Retomar a venda cuja confirmação ficou pendente? Se ela já estiver registrada, o terminal recuperará o pedido original. Se preferir conferir primeiro, cancele para abrir o histórico.'));
  } finally {
    saleForm.inert=false;button.disabled=false;button.textContent='Registrar pedido';
  }
  if(!saleForm.isConnected||currentUser?.id!==receiptSellerId)return;
  if(!outcome.orderId){
    if(outcome.message)toast(outcome.message);
    if(outcome.showHistory){
      document.getElementById('saleHistory').focus();
      void loadMySales();
    }
    return;
  }
  receiptOrderId = outcome.orderId;
  printButton.disabled = false;
  printButton.focus();
  toast('Venda registrada! Pedido #'+outcome.orderId.slice(0,8)+'.');resetSale();await loadMySales();
 };
 const commands = root.querySelector('.sale-commands');
 const printButton = document.getElementById('salePrint');
 const printOrder = async (id, button) => {
   button.disabled = true;
   try {
     await printSaleReceipt(supa, receiptSellerId, id, () =>
       commands.isConnected && document.body.classList.contains('sales-mode') && currentUser?.id === receiptSellerId);
   } catch {
     toast('Não foi possível carregar o cupom. Tente imprimir novamente.');
   } finally {
     button.disabled = false;
   }
 };
 document.getElementById('mySalesList').onclick = event => {
   const button = event.target.closest('[data-sale-receipt]');
   if (button) printOrder(button.dataset.saleReceipt, button);
 };
 printButton.onclick = async () => {
   if (lines.length) { toast('Feche a venda atual antes de imprimir o cupom.'); return; }
   if (!receiptOrderId || printButton.disabled) return;
   await printOrder(receiptOrderId, printButton);
 };
 const focusSaleField = id => {
   const input = document.getElementById(id);
   input.focus();
   if (input.select) input.select();
 };
 commands.querySelectorAll('[data-sale-focus]').forEach(button => {
   button.onclick = () => focusSaleField(button.dataset.saleFocus);
 });
 const shortcuts = {F2: 'saleProductSearch', F4: 'saleQty'};
 const form = document.getElementById('assistedSaleForm');
 const openCheckout=()=>{
   if(!lines.length){toast('Adicione pelo menos um produto.');return;}
   checkoutSection.hidden=false;
   checkoutFields.disabled=false;
   focusSaleField('saleCustomer');
 };
 commands.querySelector('[data-sale-focus="saleCustomer"]').onclick=openCheckout;
 nextButton.onclick=openCheckout;
 const resetSale=()=>{
   form.reset();
   lines=[];checkoutSection.hidden=true;checkoutFields.disabled=true;
   saleSearch.dispatchEvent(new Event('input'));
   renderLines();
 };

 const runSaleCommand = key => {
   if (form.querySelector('[type=submit]').disabled) return;
   if (key === 'F10') {
     document.getElementById('saleHistory').focus();
     void loadMySales();
     return;
   }
   if (key === 'F3') {
     if (hasPendingSaleOperation(receiptSellerId)) {
       toast('Há uma venda sem confirmação. Confira o histórico antes de limpar o atendimento.');
       runSaleCommand('F10');
       return;
     }
     if (!window.confirm('Cancelar toda a compra em andamento e limpar os dados deste atendimento?')) return;
     resetSale();
     focusSaleField('saleProductSearch');
     return;
   }
   if (!selectedLine) { toast('Selecione um produto da venda.'); return; }
   let quantity = selectedLine.quantity;
   if (key === 'F7') {
     const answer = window.prompt('Quantas unidades de ' + selectedLine.name + ' deseja retirar? Disponível na venda: ' + quantity, '1');
     if (answer === null) return;
     const requested = Number(answer);
     if (!Number.isInteger(requested) || requested < 1 || requested > quantity) {
       toast('Informe uma quantidade inteira entre 1 e ' + quantity + '.');
       return;
     }
     quantity = requested;
   }
   selectedLine.quantity -= quantity;
   if (!selectedLine.quantity) lines.splice(lines.indexOf(selectedLine), 1);
   renderLines();
   focusSaleField('saleProductSearch');
 };
 const actionButtons = new Map();
 for (const button of commands.querySelectorAll('[data-sale-key]')) {
   const key = button.dataset.saleKey;
   actionButtons.set(key, button);
   button.setAttribute('aria-keyshortcuts', key);
   button.onclick = () => runSaleCommand(key);
 }
 root.onkeydown = event => {
   if (!document.body.classList.contains('sales-mode') || !commands.isConnected) return;
   if (event.altKey || event.ctrlKey || event.metaKey) return;
   if (actionButtons.has(event.key)) {
     event.preventDefault();
     if (!event.repeat) actionButtons.get(event.key).click();
   } else if (event.key === 'F9') {
     event.preventDefault();
     if (!receiptOrderId) toast('Registre a venda para imprimir o cupom.');
     else if (!event.repeat) printButton.click();
   } else if (event.key==='F8') {
     event.preventDefault();
     openCheckout();
   } else if (shortcuts[event.key]) {
     event.preventDefault();
     focusSaleField(shortcuts[event.key]);
   } else if (event.key === 'Enter' && event.target.closest('.sale-entry') && event.target.tagName === 'INPUT') {
     event.preventDefault();
     document.getElementById('saleAddItem').click();
   }
 };
 focusSaleField('saleProductSearch');
 renderLines();
 if(hasPendingSaleOperation(receiptSellerId))toast('Há uma venda aguardando confirmação. Confira o histórico ou retome o registro usando os mesmos dados.');
 await loadMySales();
}
let salesHistoryRequest = 0;
async function loadMySales(){
 const request = ++salesHistoryRequest;
 const el=document.getElementById('mySalesList');if(!el)return;
 const sellerId=currentUser?.id;
 if(!sellerId)return;
 el.textContent='Atualizando histórico de vendas…';
 let data, error;
 try {
  ({data,error}=await supa.from('orders').select('id,customer_name,total_amount,status,payment_status,created_at,store_locations(name),order_items(product_name,quantity,unit_price,discount_amount)').eq('seller_user_id',sellerId).order('created_at',{ascending:false}).limit(30));
 } catch (failure) {
  error=failure;
 }
 if(request!==salesHistoryRequest||!el.isConnected||currentUser?.id!==sellerId)return;
 if(error){el.textContent='Não foi possível carregar as vendas recentes.';return;}
 el.innerHTML=(data||[]).map(o=>'<article class="admin-order-card"><b>Pedido #'+escapeHtml(o.id.slice(0,8))+' · '+brl(Number(o.total_amount))+'</b><small>'+new Date(o.created_at).toLocaleString('pt-BR')+' · '+escapeHtml(o.customer_name)+' · '+escapeHtml(o.store_locations?.name||'Venda online')+'</small><p>'+escapeHtml((o.order_items||[]).map(i=>i.quantity+'× '+i.product_name+' · '+brl(Number(i.unit_price))+' un.').join(' | '))+'</p><span class="admin-pill">Pedido: <strong>'+escapeHtml(salesOrderStatus(o.status))+'</strong></span> <span class="admin-pill">Pagamento: '+escapeHtml(salesPaymentStatus(o.payment_status))+'</span><button type="button" class="admin-secondary" data-sale-receipt="'+escapeHtml(o.id)+'">Imprimir cupom</button></article>').join('')||'<p>Nenhuma venda lançada por este usuário.</p>';
}

function isAdminDashboardOpen() {
 return document.body.classList.contains('admin-mode') && !document.body.classList.contains('sales-mode')
   && !document.getElementById('adminPage').hidden;
}

function setAdminPollStatus(message = '') {
 const status = document.getElementById('adminPollStatus');
 status.textContent = message;
 status.hidden = !message;
}

function pauseAdminRefresh() {
 clearTimeout(adminRefreshTimer);
 adminRefreshTimer = null;
}

function stopAdminRefresh() {
 pauseAdminRefresh();
 adminRefreshDueAt = null;
 adminDashboardRequest++;
 clearTimeout(adminOrderSearchTimer);
 adminOrderQuery={search:'',filter:'all',cursors:[null]};
 if(adminOrderFeed){
  const channel=adminOrderFeed;
  adminOrderFeed=null;
  void supa.removeChannel(channel);
 }
 setAdminPollStatus();
}

function queueAdminOrderRefresh() {
 if(!isAdminDashboardOpen())return;
 const eventDue=Date.now()+500;
 if(adminRefreshDueAt!==null&&adminRefreshDueAt<=eventDue)return;
 adminRefreshDueAt=eventDue;
 pauseAdminRefresh();
 scheduleAdminRefresh();
}

function startAdminOrderFeed(){
 if(adminOrderFeed||!isAdminDashboardOpen())return;
 const channel=supa.channel('emporio:admin:finance',{config:{private:true}});
 adminOrderFeed=channel;
 channel.on('broadcast',{event:'orders_changed'},queueAdminOrderRefresh);
 void supa.realtime.setAuth().then(()=>{
  if(adminOrderFeed===channel&&isAdminDashboardOpen())channel.subscribe(status=>{
   if(status==='SUBSCRIBED')queueAdminOrderRefresh();
  });
 }).catch(()=>{
  if(adminOrderFeed===channel)adminOrderFeed=null;
  void supa.removeChannel(channel);
 });
}

function scheduleAdminRefresh() {
 if (!isAdminDashboardOpen()) return;
 adminRefreshDueAt ??= Date.now() + adminRefreshInterval;
 if (document.hidden || adminRefreshInFlight || adminRefreshTimer !== null) return;
 adminRefreshTimer = setTimeout(refreshAdminOnTimer, Math.max(0, adminRefreshDueAt - Date.now()));
}

async function refreshAdminOnTimer() {
 adminRefreshTimer = null;
 if (!isAdminDashboardOpen() || document.hidden) return;
 adminRefreshInFlight = true;
 const dueAt = adminRefreshDueAt;
 let renewed = false;
 try {
  const { data, error } = await supa.rpc('is_admin');
  if (!isAdminDashboardOpen() || adminRefreshDueAt !== dueAt) return;
  if (error || data !== true) {
   closeAdminPage();
   if (error) toast('Não foi possível confirmar a autorização do painel.');
   await refreshAuth();
   return;
  }
  renewed = true;
  if (!document.hidden) await loadAdminDashboard({background:true});
 } catch {
  if (!isAdminDashboardOpen() || adminRefreshDueAt !== dueAt) return;
  if (!renewed) {
   closeAdminPage();
   toast('Não foi possível confirmar a autorização do painel.');
  } else setAdminPollStatus('Não foi possível atualizar os pedidos. Nova tentativa em instantes.');
 } finally {
  adminRefreshInFlight = false;
  if (adminRefreshDueAt === dueAt) adminRefreshDueAt = Date.now() + adminRefreshInterval;
  scheduleAdminRefresh();
 }
}

function resumeAdminRefresh() {
 pauseAdminRefresh();
 scheduleAdminRefresh();
}
document.addEventListener('visibilitychange', () => {
 if (document.hidden) pauseAdminRefresh();
 else resumeAdminRefresh();
});
window.addEventListener('focus', resumeAdminRefresh);

function updateOrderStatusChart(statusChart,orders){
 const counts=[0,0,0,0];
 for(const order of orders){
   if(order.status==='cancelled'||['failed','refunded'].includes(order.payment_status))counts[3]++;
   else if(order.payment_status==='paid')counts[0]++;
   else if(['confirmed','preparing','out_for_delivery'].includes(order.status))counts[1]++;
   else counts[2]++;
 }
 const legs=['Pagos','Em andamento e não pagos','Pendentes','Cancelados, falhos ou estornados'];
 const colors=['#405b47','#a2632a','#7d4561','#9d978a'];
 let boundary=0;
 const segments=counts.map((count,i)=>{
   const start=boundary;
   boundary+=orders.length?count/orders.length*100:0;
   return colors[i]+' '+start+'% '+boundary+'%';
 });
 statusChart.innerHTML='<h2>Situação dos pedidos</h2><div class="order-chart"><div class="order-donut" aria-hidden="true"><strong>'+orders.length+'</strong></div><div><ul>'+legs.map((label,i)=>'<li><i style="background:'+colors[i]+'"></i><span>'+label+'</span><b>'+counts[i]+'</b></li>').join('')+'</ul><small>Até 250 pedidos recentes. Cada pedido aparece uma vez.</small></div></div>';
 if(orders.length)statusChart.querySelector('.order-donut').style.background='conic-gradient('+segments.join(',')+')';
}

function applyAdminOrderFilter(content){
 clearTimeout(adminOrderSearchTimer);
 adminDashboardRequest++;
 adminOrderQuery={search:content.querySelector('#adminOrderSearch').value.trim(),
   filter:content.querySelector('#adminOrderFilter').value,cursors:[null]};
 adminOrderSearchTimer=setTimeout(()=>void loadAdminDashboard({background:true}),180);
}

function updateAdminOrderPaging(content, orders, hasMore){
 const next=content.querySelector('#adminOrderNext');
 const previous=content.querySelector('#adminOrderPrevious');
 const counter=content.querySelector('#adminOrderPage');
 if(!next || !previous || !counter)return;
 next.disabled=!hasMore;
 previous.disabled=adminOrderQuery.cursors.length===1;
 counter.textContent='Página '+adminOrderQuery.cursors.length;
 next.onclick=()=>{
   const last=orders.at(-1);
   if(!last||next.disabled)return;
   next.disabled=true;
   adminOrderQuery.cursors.push({at:last.created_at,id:last.id});
   void loadAdminDashboard({background:true});
 };
 previous.onclick=()=>{
   if(previous.disabled)return;
   previous.disabled=true;
   adminOrderQuery.cursors.pop();
   void loadAdminDashboard({background:true});
 };
}

function updateAdminFinancialView(content,stats,chart,methods,ordersHtml,orders,hasMore){
 const fields={
  revenue_paid:brl(Number(stats.revenue_paid||0)),
  revenue_gross:brl(Number(stats.revenue_gross||0)),
  refunds_total:brl(Number(stats.refunds_total||0)),
  refunds_without_evidence:Number(stats.refunds_without_evidence||0),
  sales_total:brl(Number(stats.sales_total||0)),
  pending_amount:brl(Number(stats.pending_amount||0)),
  orders_total:Number(stats.orders_total||0),
  orders_confirmed:Number(stats.orders_confirmed||0),
  orders_paid:Number(stats.orders_paid||0),
  orders_pending:Number(stats.orders_pending||0),
  orders_completed:Number(stats.orders_completed||0),
  discounts_total:brl(Number(stats.discounts_total||0)),
  whatsapp_sales:brl(Number(stats.whatsapp_sales||0)),
  online_sales:brl(Number(stats.online_sales||0)),
  payment_counts:Number(stats.orders_paid||0)+' pagos · '+Number(stats.orders_pending||0)+' pendentes',
  pending_count:Number(stats.orders_pending||0)+' pedido(s) não pagos'
 };
 for(const node of content.querySelectorAll('[data-finance-field]'))node.textContent=fields[node.dataset.financeField];
 const methodsNode=content.querySelector('.admin-methods');
 if(methodsNode.innerHTML!==methods)methodsNode.innerHTML=methods;
 updateOrderStatusChart(content.querySelector('#adminOrderStatusChart'),chart);
 if(document.activeElement?.closest('#adminOrdersList select'))return;
 const list=content.querySelector('#adminOrdersList');
 const orderId=details=>details.parentElement.querySelector('[data-order-status]').dataset.orderStatus;
 const expanded=new Set([...list.querySelectorAll('details[open]')].map(orderId));
 list.innerHTML=ordersHtml;
 for(const details of list.querySelectorAll('details'))details.open=expanded.has(orderId(details));
 updateAdminOrderPaging(content,orders,hasMore);
}

async function loadAdminDashboard({background = false} = {}){
 if (!isAdminDashboardOpen()) return;
 scheduleAdminRefresh();
 if(!background)startAdminOrderFeed();
 const content=document.getElementById('adminContent');
 if(background&&!content.querySelector('#adminOrdersList'))return;
 const request = ++adminDashboardRequest;
 if (!background) content.innerHTML='<p>Carregando dados do negócio...</p>';
 const {search,filter,cursors}=adminOrderQuery;
 const cursor=cursors.at(-1);
 const responses=await Promise.all([
  supa.rpc('admin_order_dashboard',{p_search:search,p_filter:filter,p_before_at:cursor?.at??null,p_before_id:cursor?.id??null}),
  ...(background?[]:[
  supa.from('profiles').select('id,full_name,phone,created_at').order('created_at',{ascending:false}).limit(500),
  loadAdminProducts(supa,'id,name,category,country,price,compare_at_price,promotion_day,promotion_price,description,active,image_url,image_alt,'+PROFILE_FIELDS,
    ()=>request===adminDashboardRequest && isAdminDashboardOpen()),
  supa.rpc('admin_list_sales_staff')
  ]),
 ]);
 const [snapshot,pr,cr,staffRes]=responses;
 if (request !== adminDashboardRequest || !isAdminDashboardOpen()) return;
 if (background && document.hidden) return;
 const failure=responses.find(x=>x.error);
 if (failure) {
  if (background) setAdminPollStatus('Não foi possível atualizar os pedidos. Nova tentativa em instantes.');
  else content.innerHTML='<div class="admin-empty">Não foi possível carregar os dados: '+escapeHtml(failure.error.message)+'</div>';
  return;
 }
 setAdminPollStatus();
 const {summary:stats,orders,chart,has_more:hasMore}=snapshot.data;
 const profiles=pr?.data||[],productRows=cr?.data||[],salesStaff=staffRes?.data||[];
 const methodLabels={pix:'Pix',dinheiro:'Dinheiro',cartao_entrega:'Cartão na entrega'};
 const paymentLabels={pending:'Não pago',paid:'Pago',failed:'Falhou',refunded:'Estornado'};
 const orderLabels={received:'Recebido',confirmed:'Confirmado',preparing:'Em preparação',out_for_delivery:'Saiu para entrega',completed:'Concluído',cancelled:'Cancelado'};
 const methods=(stats.payment_methods||[]).map(x=>'<div class="admin-method"><small>'+escapeHtml(methodLabels[x.method]||x.method||'Outro')+'</small><b>'+brl(Number(x.amount))+'</b><small>'+Number(x.orders)+' pagamento(s) confirmado(s)</small><small>Bruto: '+brl(Number(x.gross||0))+' · Estornos: '+brl(Number(x.refunds||0))+'</small></div>').join('')||'<div class="admin-empty">Nenhum pagamento confirmado.</div>';
 const ordersHtml=orders.map(o=>{
  const items=(o.order_items||[]).map(i=>'<li>'+escapeHtml(i.quantity+'× '+i.product_name)+' · Unitário: '+brl(Number(i.list_unit_price||i.unit_price))+(Number(i.discount_amount)>0?' · Desconto: '+brl(Number(i.discount_amount)):'')+' · Total: '+brl(Number(i.line_total||i.quantity*i.unit_price))+'</li>').join('');
  const channel=o.sales_channel==='whatsapp'?'Venda assistida · WhatsApp':'Pedido pelo site';
  const store=o.store_locations?.name||'Unidade não definida / venda online';
  const seller=o.seller_name?(' · Atendente: '+escapeHtml(o.seller_name)+' ('+escapeHtml(o.seller_email||'')+')'):'';
  return '<article class="admin-order-card"><div class="admin-order-head"><b>Pedido #'+escapeHtml(o.id.slice(0,8))+' · '+brl(Number(o.total_amount))+'</b><span class="admin-pill">'+escapeHtml(paymentLabels[o.payment_status]||'Não pago')+'</span></div><small>'+new Date(o.created_at).toLocaleString('pt-BR')+' · '+escapeHtml(o.customer_name)+' · '+escapeHtml(o.customer_phone)+'</small><p><b>Origem:</b> '+channel+'<br><b>Unidade vinculada:</b> '+escapeHtml(store)+seller+'<br><b>Entrega/retirada:</b> '+escapeHtml(o.delivery_address)+'<br><b>Pagamento:</b> '+escapeHtml(methodLabels[o.payment_method]||o.payment_method||'—')+'</p><details><summary>Detalhamento financeiro e itens</summary><p>Subtotal: '+brl(Number(o.subtotal_amount||o.total_amount))+'<br>Descontos totais: '+brl(Number(o.discount_amount||0))+'<br><b>Valor final: '+brl(Number(o.total_amount))+'</b></p><ul>'+items+'</ul></details><div class="admin-order-controls"><label>Andamento<select data-order-status="'+escapeHtml(o.id)+'" data-current="'+escapeHtml(o.status)+'">'+Object.entries(orderLabels).map(([v,l])=>'<option value="'+v+'" '+(o.status===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label><label>Pagamento<select data-payment-status="'+escapeHtml(o.id)+'" data-current="'+escapeHtml(o.payment_status)+'">'+Object.entries(paymentLabels).map(([v,l])=>'<option value="'+v+'" '+((o.payment_status||'pending')===v?'selected':'')+'>'+l+'</option>').join('')+'</select></label></div></article>';
 }).join('')||'<div class="admin-empty">Nenhum pedido registrado até agora.</div>';
 if(background){
  updateAdminFinancialView(content,stats,chart,methods,ordersHtml,orders,hasMore);
  return;
 }
 const productOptions=key=>[...new Set(productRows.map(p=>p[key]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'))
   .map(value=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(value)+'</option>').join('');
 const productFilters='<form id="adminProductFilters" class="admin-heading-tools admin-product-filters"><label>Buscar produto<input type="search" name="search" class="admin-filter" placeholder="Nome ou identificador"></label>'+
  '<label>Categoria<select name="category" class="admin-filter"><option value="">Todas</option>'+productOptions('category')+'</select></label>'+
  '<label>País<select name="country" class="admin-filter"><option value="">Todos</option>'+productOptions('country')+'</select></label>'+
  '<label>Publicação<select name="publication" class="admin-filter"><option value="">Todos</option><option value="true">Publicado</option><option value="false">Oculto</option></select></label>'+
  '<label>Promoção<select name="promotion" class="admin-filter"><option value="">Todas</option><option value="true">Com promoção</option><option value="false">Sem promoção</option></select></label>'+
  '<button type="button" id="clearAdminProductFilters" class="admin-secondary">Limpar filtros</button></form><p id="adminProductMatches" role="status"></p>';
 const productAdminRows=productRows.map(p=>'<tr data-catalog-product="'+escapeHtml(p.id)+'"><td><div class="admin-product-cell">'+(catalogImageUrl(p.image_url)?'<img src="'+escapeHtml(catalogImageUrl(p.image_url))+'" alt="" loading="lazy">':'<span class="admin-product-placeholder">M</span>')+'<b>'+escapeHtml(p.name)+'</b></div></td><td>'+escapeHtml(p.category||'')+'</td><td>'+brl(Number(p.price))+(p.compare_at_price&&Number(p.compare_at_price)>Number(p.price)?'<br><small class="admin-old-price">'+brl(Number(p.compare_at_price))+' · '+Math.round((1-Number(p.price)/Number(p.compare_at_price))*100)+'% OFF</small>':'')+'</td><td>'+(p.active?'Publicado':'Oculto')+'</td><td><button class="admin-secondary" type="button" data-edit="'+escapeHtml(p.id)+'">Editar</button> <button class="admin-secondary" type="button" data-toggle="'+escapeHtml(p.id)+'" data-active="'+p.active+'">'+(p.active?'Ocultar':'Publicar')+'</button></td></tr>').join('');
 content.innerHTML=
 '<section class="admin-welcome" style="display:flex;align-items:center;gap:18px;margin:0 0 22px;padding:22px 26px;border:1px solid #e9e3da;border-left:4px solid #9b7955;border-radius:14px;background:#f8f6f2;color:#292724;box-shadow:0 5px 18px rgba(35,31,27,.045)"><div style="flex:0 0 42px;width:42px;height:42px;display:grid;place-items:center;border-radius:50%;background:#eee8df;color:#806548;font-family:Georgia,serif;font-size:22px">M</div><div style="min-width:0"><div style="font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:#8a755d;font-weight:700;margin-bottom:5px">EMPÓRIO MILÃO · CENTRAL DE GESTÃO</div><h2 style="font-family:Georgia,serif;font-size:clamp(21px,3vw,28px);font-weight:500;line-height:1.2;margin:0 0 5px;color:#292724">Seja bem-vindo, Sr. Luiz, ao controle da sua empresa.</h2><p style="font-size:13px;line-height:1.5;color:#6d6861;margin:0">Acompanhe os resultados e a operação em um só lugar.</p></div></section>'+
 '<div class="admin-kpis"><div class="admin-kpi"><small>Faturamento recebido líquido</small><strong data-finance-field="revenue_paid">'+brl(Number(stats.revenue_paid||0))+'</strong><em>Pagos, inclusive cancelados sem estorno</em></div><div class="admin-kpi"><small>Recebimentos brutos</small><strong data-finance-field="revenue_gross">'+brl(Number(stats.revenue_gross||0))+'</strong><em>Pagos e estornados</em></div><div class="admin-kpi"><small>Estornos registrados</small><strong data-finance-field="refunds_total">'+brl(Number(stats.refunds_total||0))+'</strong><em>Valor integral dos pedidos estornados</em></div><div class="admin-kpi"><small>Vendas não canceladas</small><strong data-finance-field="sales_total">'+brl(Number(stats.sales_total||0))+'</strong><em>Valor total dos pedidos válidos</em></div><div class="admin-kpi"><small>Valores a receber</small><strong data-finance-field="pending_amount">'+brl(Number(stats.pending_amount||0))+'</strong><em data-finance-field="pending_count">'+Number(stats.orders_pending||0)+' pedido(s) não pagos</em></div><div class="admin-kpi"><small>Total de pedidos</small><strong data-finance-field="orders_total">'+Number(stats.orders_total||0)+'</strong><em data-finance-field="payment_counts">'+Number(stats.orders_paid||0)+' pagos · '+Number(stats.orders_pending||0)+' pendentes</em></div><div class="admin-kpi"><small>Pedidos confirmados</small><strong data-finance-field="orders_confirmed">'+Number(stats.orders_confirmed||0)+'</strong><em>Confirmados ou em andamento</em></div></div>'+
 '<div class="admin-kpis" style="margin-top:13px"><div class="admin-kpi"><small>Pedidos pagos</small><strong data-finance-field="orders_paid">'+Number(stats.orders_paid||0)+'</strong><em>Pagamento confirmado</em></div><div class="admin-kpi"><small>Pedidos não pagos</small><strong data-finance-field="orders_pending">'+Number(stats.orders_pending||0)+'</strong><em>Aguardando recebimento</em></div><div class="admin-kpi"><small>Pedidos concluídos</small><strong data-finance-field="orders_completed">'+Number(stats.orders_completed||0)+'</strong><em>Entrega finalizada</em></div><div class="admin-kpi"><small>Clientes cadastrados</small><strong>'+profiles.length+'</strong><em>Perfis carregados</em></div></div>'+
 '<div class="admin-kpis" style="margin-top:13px"><div class="admin-kpi"><small>Descontos concedidos</small><strong data-finance-field="discounts_total">'+brl(Number(stats.discounts_total||0))+'</strong><em>Pedidos não cancelados</em></div><div class="admin-kpi"><small>Vendas pelo WhatsApp</small><strong data-finance-field="whatsapp_sales">'+brl(Number(stats.whatsapp_sales||0))+'</strong><em>Vendas assistidas</em></div><div class="admin-kpi"><small>Vendas pelo site</small><strong data-finance-field="online_sales">'+brl(Number(stats.online_sales||0))+'</strong><em>Pedidos online</em></div></div>'+
 '<section class="admin-section"><h2>Financeiro por método de pagamento</h2><div class="admin-methods">'+methods+'</div><p style="font-size:11px;color:#7c7164;margin:12px 0 0">Valores calculados pelos status registrados no painel. Cancelar um pedido pago mantém o recebimento até que o pagamento seja marcado como estornado. O estorno considera o valor registrado no recebimento. Estornos antigos sem evidência de valor, excluídos dos totais: <b data-finance-field="refunds_without_evidence">'+Number(stats.refunds_without_evidence||0)+'</b>.</p></section>'+
 '<section class="admin-section"><h2>Pedidos e recebimentos</h2><div class="admin-heading-tools"><input class="admin-filter" id="adminOrderSearch" maxlength="120" placeholder="Buscar cliente, telefone ou pedido"><select class="admin-filter" id="adminOrderFilter"><option value="all">Todos</option><option value="paid">Pagos</option><option value="pending">Não pagos</option><option value="cancelled">Cancelados</option></select></div><div id="adminOrdersList">'+ordersHtml+'</div><div class="admin-heading-tools"><button id="adminOrderPrevious" type="button" class="admin-secondary">Anterior</button><span id="adminOrderPage" role="status"></span><button id="adminOrderNext" type="button" class="admin-secondary">Próxima</button></div><p style="font-size:11px;color:#887e70">Pesquisa em todo o histórico. O gráfico usa até 250 pedidos recentes; os indicadores consideram o histórico completo.</p></section>'+
 '<section class="admin-section"><h2>Equipe de vendas online</h2><p style="font-size:13px;color:#786e61">Libere o e-mail de acesso ao caixa. O terminal usa o nome cadastrado aqui e vincula as vendas a essa conta.</p><form id="salesStaffForm" class="admin-form"><div class="admin-form-grid"><label>Nome do atendente<input id="staffName" required maxlength="100" placeholder="Nome e sobrenome"></label><label>E-mail autorizado<input id="staffEmail" type="email" required maxlength="180" placeholder="atendente@empresa.com"></label><label>Status<select id="staffActive"><option value="true">Ativo</option><option value="false">Bloqueado</option></select></label></div><button type="submit" class="admin-primary">Salvar acesso de atendente</button></form><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Atendente</th><th>E-mail</th><th>Acesso</th></tr></thead><tbody>'+salesStaff.map(s=>'<tr><td>'+escapeHtml(s.full_name)+'</td><td>'+escapeHtml(s.email)+'</td><td>'+(s.active?'Ativo':'Bloqueado')+'</td></tr>').join('')+'</tbody></table></div><p style="font-size:12px;color:#786e61">Link de acesso para a equipe: <a href="?vendas=1" target="_blank" rel="noopener">Abrir lançamento de vendas</a>. O atendente precisa ter uma conta cadastrada com o mesmo e-mail liberado.</p></section>'+
 '<section class="admin-section"><div class="admin-section-heading"><div><h2>Cadastro e catálogo de produtos</h2><p>Edite preços, promoções, imagens e informações exibidas na vitrine.</p></div><button type="button" class="admin-secondary" id="centralizeProductImages">Centralizar fotos já cadastradas</button></div><form id="productForm" class="admin-form"><input id="editProductId" type="hidden"><div class="admin-form-grid"><label>Nome<input id="pName" required maxlength="120"></label><label>Categoria<select id="pCategory" required><option value="">Selecione uma categoria</option>'+[...categories.map(([label])=>label),...ALCOHOL_FREE_WINES].map(label=>'<option value="'+escapeHtml(label)+'">'+escapeHtml(label)+'</option>').join('')+'</select></label><label>País<select id="pCountry"><option value="">Não se aplica</option>'+countries.map(c=>'<option value="'+escapeHtml(c[0])+'">'+escapeHtml(c[0])+'</option>').join('')+'</select></label><label>Preço atual (R$)<input id="pPrice" type="number" min="0.01" step="0.01" required></label><label>Preço anterior (R$)<input id="pComparePrice" type="number" min="0.01" step="0.01"></label><label>Descrição<input id="pDescription" maxlength="240"></label><label>Imagem do produto (JPG, PNG ou WEBP)<input id="pImageFile" type="file" accept="image/jpeg,image/png,image/webp"></label><label>URL da imagem atual (opcional)<input id="pImageUrl" type="url" maxlength="1000" placeholder="https://..."></label></div><div class="admin-actions"><button type="submit" class="admin-primary">Salvar produto</button><button type="button" class="admin-secondary" id="clearProduct">Limpar</button></div></form>'+productFilters+'<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Produto</th><th>Categoria</th><th>Preço</th><th>Status</th><th>Ações</th></tr></thead><tbody>'+productAdminRows+'</tbody></table></div></section>'+
 '<section class="admin-section"><h2>Clientes cadastrados</h2><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Cliente</th><th>WhatsApp</th><th>Cadastro</th></tr></thead><tbody>'+profiles.map(p=>'<tr><td>'+escapeHtml(p.full_name||'Cliente')+'</td><td>'+escapeHtml(p.phone||'—')+'</td><td>'+new Date(p.created_at).toLocaleDateString('pt-BR')+'</td></tr>').join('')+'</tbody></table></div></section>';
 
 const adminAreaConfig=[
  {id:'discounts',label:'Descontos para clientes',desc:'Regra de desconto, autorizações e limites por atendente.'},
  {id:'discountPins',label:'PINs de desconto',desc:'Gere e desative códigos de autorização.'},
  {id:'orders',label:'Pedidos online',desc:'Acompanhe pedidos, andamento e pagamentos.'},
  {id:'finance',label:'Faturamento detalhado',desc:'Recebimentos separados por forma de pagamento.'},
  {id:'promotions',label:'Promoções do dia',desc:'Escolha os vinhos em oferta para hoje.'},
  {id:'products',label:'Produtos e catálogo',desc:'Cadastro, preços, promoções e publicação.'},
  {id:'customers',label:'Clientes',desc:'Consulte os clientes cadastrados.'},
  {id:'profiles',label:'Fichas dos vinhos',desc:'Revise perfis, harmonizações e descrições.'},
  {id:'sommelier',label:'Sommelier',desc:'Veja as preferências mais procuradas.'},
  {id:'gifts',label:'Kits Presente',desc:'Gerencie embalagens, kits prontos e cartões.'}
 ];
 const areaNav=document.createElement('section');areaNav.className='admin-area-selector';
 areaNav.innerHTML='<div class="admin-area-selector-heading"><div><span>GESTÃO ORGANIZADA</span><h2>Áreas de acesso</h2><p>Selecione uma área para abrir seus controles.</p></div></div><div class="admin-area-buttons">'+adminAreaConfig.map(a=>'<button type="button" class="admin-area-button" data-open-admin-area="'+a.id+'" aria-expanded="false"><span><b>'+a.label+'</b><small>'+a.desc+'</small></span><i>'+storeIcon("arrow-out")+'</i></button>').join('')+'</div>';
 const kpiBlocks=content.querySelectorAll(':scope > .admin-kpis');
 if(kpiBlocks.length>=3)kpiBlocks[2].insertAdjacentElement('afterend',areaNav);else content.prepend(areaNav);
 const panelsWrap=document.createElement('div');panelsWrap.className='admin-area-panels';areaNav.insertAdjacentElement('afterend',panelsWrap);
 const areaPanels={};adminAreaConfig.forEach(a=>{const panel=document.createElement('div');panel.className='admin-area-panel';panel.dataset.adminAreaPanel=a.id;panel.hidden=true;panelsWrap.appendChild(panel);areaPanels[a.id]=panel;});
 const adminSections=Array.from(content.querySelectorAll(':scope > .admin-section'));
 adminSections.forEach(section=>{
  const heading=(section.querySelector('h2')?.textContent||'').trim().toLowerCase();
  let area='products';
  if(heading.includes('financeiro por método'))area='finance';
  else if(heading.includes('pedidos e recebimentos'))area='orders';
  else if(heading.includes('equipe de vendas'))area='discounts';
  else if(heading.includes('clientes cadastrados'))area='customers';
  areaPanels[area].appendChild(section);
 });

 const statusChart=document.createElement('section');
 statusChart.className='admin-section';
 statusChart.id='adminOrderStatusChart';
 updateOrderStatusChart(statusChart,chart);
 areaPanels.finance.prepend(statusChart);

 const productsById=new Map(productRows.map(product=>[product.id,product]));
 const promotionPanel=areaPanels.promotions;
 const wines=productRows.filter(p=>p.active&&isWine(p));
 promotionPanel.innerHTML='<section class="admin-section"><h2>Promoções do dia</h2><p>Escolha o vinho e informe o preço da oferta. O preço normal volta à meia-noite de Goiânia.</p><form class="admin-form promo-form"><div class="promo-catalog"><label>Buscar vinho por nome ou país<input type="search" id="promoSearch" autocomplete="off"></label><label>Vinho em oferta<select id="promoWine" size="8" required></select></label><small id="promoMatches" role="status"></small></div><div class="promo-price"><div id="promoPreview"></div><label>Preço da oferta (R$)<input id="promoPrice" type="number" min="0.01" step="0.01" required></label><button class="admin-primary" type="submit">Publicar oferta de hoje</button></div></form><h3>Ofertas publicadas hoje</h3><ul class="promo-current"></ul></section>';
 const promoForm=promotionPanel.querySelector('form'),promoSearch=promotionPanel.querySelector('#promoSearch');
 const promoSelect=promotionPanel.querySelector('#promoWine'),promoPrice=promotionPanel.querySelector('#promoPrice');
 const promoPreview=promotionPanel.querySelector('#promoPreview'),promoButton=promoForm.querySelector('button');
 const promoList=promotionPanel.querySelector('.promo-current'),today=storeDay();
 const showWine=()=>{
   const wine=productsById.get(promoSelect.value);
   promoButton.disabled=!wine;
   promoPrice.value=wine&&wine.promotion_day===today&&wine.promotion_price?Number(wine.promotion_price).toFixed(2):'';
   if(wine)promoPrice.max=(Number(wine.price)-.01).toFixed(2);
   else promoPrice.removeAttribute('max');
   promoPreview.innerHTML=wine?
     (catalogImageUrl(wine.image_url)?'<img src="'+escapeHtml(catalogImageUrl(wine.image_url))+'" alt="" loading="lazy">':'')+
     '<div><b>'+escapeHtml(wine.name)+'</b><small>Preço normal · '+brl(Number(wine.price))+'</small></div>':
     '<p>Selecione um vinho do catálogo.</p>';
 };
 const filterWines=()=>{
   const selected=promoSelect.value;
   const term=searchKey(promoSearch.value);
   const matches=wines.filter(wine=>searchKey(wine.name+' '+(wine.country||'')).includes(term));
   promoSelect.replaceChildren(...matches.map(wine=>new Option(wine.name+' · '+brl(Number(wine.price)),wine.id)));
   promoSelect.value=selected;
   if(matches.length===1)promoSelect.selectedIndex=0;
   promotionPanel.querySelector('#promoMatches').textContent=matches.length+' vinho(s) encontrado(s).';
   showWine();
 };
 promoSelect.onchange=showWine;
 promoSearch.oninput=filterWines;
 filterWines();
 for(const wine of wines.filter(product=>product.promotion_day===today)){
   const row=document.createElement('li');
   row.append(wine.name+' · '+brl(catalogPrice(wine,today))+' ');
   const remove=document.createElement('button');
   remove.type='button';remove.className='admin-secondary';remove.textContent='Retirar oferta';
   remove.onclick=()=>savePromotion(wine.id,null,null,remove);
   row.append(remove);promoList.append(row);
 }
 if(!promoList.children.length)promoList.innerHTML='<li>Nenhuma oferta publicada hoje.</li>';
 promoForm.onsubmit=event=>{
   event.preventDefault();
   const wine=productsById.get(promoSelect.value),value=Number(promoPrice.value);
   if(!wine||!(value>0&&value<Number(wine.price))){toast('Informe um preço menor que o preço normal.');return;}
   return savePromotion(wine.id,storeDay(),value,promoButton);
 };
 async function savePromotion(id,day,price,button){
   button.disabled=true;
   const {data,error}=await supa.from('products').update({promotion_day:day,promotion_price:price}).eq('id',id).select('id').single();
   if(error||!data){button.disabled=false;toast('Não foi possível atualizar a promoção.');return;}
   await catalogRequest;
   const refreshed=await loadProducts();
   const publicProduct=products.find(product=>product.id===id);
   const confirmed=refreshed&&publicProduct&&(day
     ? publicProduct.promotion_day===day&&Number(publicProduct.promotion_price)===price&&publicProduct.price===price
     : publicProduct.promotion_day==null&&publicProduct.promotion_price==null);
   toast(confirmed?(day?'Oferta publicada no catálogo.':'Oferta retirada do catálogo.')
     :'Alteração salva no ADM. A atualização no catálogo ainda não foi confirmada.');
   await loadAdminDashboard();
 }
 const discountPolicy=document.createElement('div');discountPolicy.className='admin-discount-policy-note';
 discountPolicy.innerHTML='<b>Política de descontos vigente</b><p>O desconto é opcional e pode ser em percentual ou em reais. Acima de 3% do subtotal, é obrigatória a senha de autorização.</p>';
 areaPanels.discounts.prepend(discountPolicy);
 const discountPins=mountDiscountPins(areaPanels.discountPins,supa);
 const setAdminArea=key=>{
  if(key!=='discountPins')discountPins.clear();
  activeAdminArea=key;
  Object.entries(areaPanels).forEach(([id,panel])=>panel.hidden=id!==key);
  content.querySelectorAll('[data-open-admin-area]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.openAdminArea===key)));
  if(key==='discountPins')void discountPins.load();
 };
 areaNav.querySelectorAll('[data-open-admin-area]').forEach(button=>button.onclick=()=>setAdminArea(activeAdminArea===button.dataset.openAdminArea?'':button.dataset.openAdminArea));
 setAdminArea(activeAdminArea);
 let profileEditor;
 const featuresAdminPromise=import('./admin-catalog-profile.mjs').then(module=>{
   if(!content.contains(areaPanels.profiles))return;
   profileEditor=module.mountCatalogAdmin({supa,productRows,orders,areas:areaPanels,content,toast,refresh:loadAdminDashboard});
   const selected=productRows.find(row=>row.id===document.getElementById('editProductId')?.value);
   if(selected)profileEditor.fill(selected);
 }).catch(()=>toast('Não foi possível abrir as áreas de fichas e kits.'));
 const orderList=content.querySelector('#adminOrdersList');
 orderList.addEventListener('focusout',event=>{
  if(event.target.matches('select'))queueAdminOrderRefresh();
 });
 orderList.onchange=async event=>{
  const select=event.target;
  const {orderStatus,paymentStatus}=select.dataset;
  const orderId=orderStatus||paymentStatus;
  if(!orderId)return;
  const field=orderStatus?'status':'payment_status';
  const previous=select.dataset.current;
  const next=select.value;
  if(next===previous)return;
  select.disabled=true;
  try{
   const {data,error}=await supa.from('orders').update({[field]:next,updated_at:new Date().toISOString()})
     .eq('id',orderId).eq(field,previous).select('id').maybeSingle();
   if(error || !data){
     select.value=previous;
     toast(error?.code==='22023' ? 'Transição de pagamento inválida. Só é possível estornar um pagamento registrado.'
       : 'O pedido mudou ou não pôde ser atualizado. Confira o histórico.');
   }else{
     select.dataset.current=next;
     toast(orderStatus?'Andamento atualizado.':'Pagamento atualizado.');
   }
  }catch{select.value=previous;toast('Falha ao atualizar pedido.');}
  finally{
   select.disabled=false;
   select.blur();
   await loadAdminDashboard({background:true}).catch(()=>setAdminPollStatus('Não foi possível atualizar os pedidos.'));
   queueAdminOrderRefresh();
  }
 };
 const productFilterForm=content.querySelector('#adminProductFilters');
 const productMatches=content.querySelector('#adminProductMatches');
 const catalogRows=[...content.querySelectorAll('[data-catalog-product]')];
 function applyProductFilters(){
   const filters=Object.fromEntries(new FormData(productFilterForm));
   const day=storeDay();
   let count=0;
   for(const row of catalogRows){
     row.hidden=!matchesAdminProduct(productsById.get(row.dataset.catalogProduct),filters,p=>catalogPrice(p,day));
     if(!row.hidden)count++;
   }
   productMatches.textContent=count ? count+' produto(s)' : 'Nenhum produto encontrado com estes filtros.';
 }
 productFilterForm.addEventListener('input',applyProductFilters);
 productFilterForm.addEventListener('change',applyProductFilters);
 productFilterForm.querySelector('#clearAdminProductFilters').onclick=()=>{productFilterForm.reset();applyProductFilters();};
 productFilterForm.addEventListener('submit',event=>event.preventDefault());
 applyProductFilters();
 document.getElementById('salesStaffForm').onsubmit=async e=>{e.preventDefault();const {error}=await supa.rpc('admin_manage_sales_staff',{p_email:document.getElementById('staffEmail').value.trim().toLowerCase(),p_full_name:document.getElementById('staffName').value.trim(),p_active:document.getElementById('staffActive').value==='true',p_max_discount_percent:3});if(error){toast('Não foi possível salvar o acesso: '+error.message);return;}toast('Permissão de vendas atualizada.');await loadAdminDashboard();};
 document.getElementById('centralizeProductImages').onclick=async()=>{const button=document.getElementById('centralizeProductImages');button.disabled=true;button.textContent='Centralizando imagens...';const {data,error}=await supa.functions.invoke('centralize-product-images');button.disabled=false;button.textContent='Centralizar fotos já cadastradas';if(error){toast('Não foi possível centralizar as fotos: '+error.message);return;}toast('Imagens centralizadas: '+Number(data?.migrated||0)+' · ignoradas: '+Number(data?.skipped||0));await loadProducts();await loadAdminDashboard();};
 document.getElementById('productForm').onsubmit=async e=>{e.preventDefault();const id=document.getElementById('editProductId').value,name=document.getElementById('pName').value.trim(),imageFile=document.getElementById('pImageFile').files[0];let imageUrl=document.getElementById('pImageUrl').value.trim()||null;const oldValue=Number(document.getElementById('pComparePrice').value)||null;const payload={name,category:document.getElementById('pCategory').value.trim(),country:document.getElementById('pCountry').value.trim()||null,price:Number(document.getElementById('pPrice').value),compare_at_price:oldValue&&oldValue>Number(document.getElementById('pPrice').value)?oldValue:null,description:document.getElementById('pDescription').value.trim(),...(id?{}:{active:true}),updated_at:new Date().toISOString()};await featuresAdminPromise;if(profileEditor)Object.assign(payload,profileEditor.read());if(!name||!payload.category||!Number.isFinite(payload.price)||payload.price<=0){toast('Confira nome, categoria e preço atual.');return;}if(imageFile&&(!['image/jpeg','image/png','image/webp'].includes(imageFile.type)||imageFile.size>8*1024*1024)){toast('A imagem deve ser JPG, PNG ou WEBP e ter até 8 MB.');return;}const result=id?await supa.from('products').update(payload).eq('id',id):await supa.from('products').insert({...payload,id:slugify(name)+'-'+Date.now().toString(36)}).select('id').single();if(result.error){toast('Erro ao salvar produto: '+result.error.message);return;}const productId=id||result.data.id;if(imageFile){const ext=imageFile.type==='image/png'?'png':imageFile.type==='image/webp'?'webp':'jpg',path='products/'+productId+'.'+ext;const {error:uploadError}=await supa.storage.from('product-images').upload(path,imageFile,{upsert:true,contentType:imageFile.type,cacheControl:'31536000'});if(uploadError){toast('Produto salvo, mas falha ao centralizar a imagem: '+uploadError.message);return;}imageUrl=supa.storage.from('product-images').getPublicUrl(path).data.publicUrl;}if(imageUrl!==null){const {error:imageError}=await supa.from('products').update({image_url:imageUrl,image_alt:name,updated_at:new Date().toISOString()}).eq('id',productId);if(imageError){toast('Produto salvo, mas não foi possível atualizar a imagem: '+imageError.message);return;}}toast('Produto e imagem salvos.');await loadProducts();await loadAdminDashboard();};
 document.getElementById('clearProduct').onclick=()=>{document.getElementById('productForm').reset();document.getElementById('editProductId').value='';document.getElementById('pImageUrl').value='';document.getElementById('pImageFile').value='';profileEditor?.fill({});};
 content.querySelectorAll('[data-edit]').forEach(btn=>btn.onclick=()=>{const p=productRows.find(x=>x.id===btn.dataset.edit);if(!p)return;document.getElementById('editProductId').value=p.id;document.getElementById('pName').value=p.name;const categorySelect=document.getElementById('pCategory'),countrySelect=document.getElementById('pCountry');if(p.category&&!Array.from(categorySelect.options).some(o=>o.value===p.category))categorySelect.add(new Option(p.category,p.category));if(p.country&&!Array.from(countrySelect.options).some(o=>o.value===p.country))countrySelect.add(new Option(p.country,p.country));categorySelect.value=p.category;countrySelect.value=p.country||'';document.getElementById('pPrice').value=p.price;document.getElementById('pComparePrice').value=p.compare_at_price||'';document.getElementById('pDescription').value=p.description||'';document.getElementById('pImageUrl').value=p.image_url||'';document.getElementById('pImageFile').value='';profileEditor?.fill(p);document.getElementById('productForm').scrollIntoView({behavior:'smooth',block:'center'});});
 content.querySelectorAll('[data-toggle]').forEach(btn=>btn.onclick=async()=>{const {error}=await supa.from('products').update({active:btn.dataset.active!=='true',updated_at:new Date().toISOString()}).eq('id',btn.dataset.toggle);if(error){toast('Não foi possível alterar o produto.');return;}await loadProducts();await loadAdminDashboard();});
 content.querySelector('#adminOrderSearch').value=search;
 content.querySelector('#adminOrderFilter').value=filter;
 updateAdminOrderPaging(content,orders,hasMore);
 content.querySelector('#adminOrderSearch').oninput=()=>applyAdminOrderFilter(content);
 content.querySelector('#adminOrderFilter').onchange=()=>applyAdminOrderFilter(content);
 showAdminWelcomeNotification(currentUser?.id);
}
adminOpenButton.onclick=()=>openAdminPanel();
salesOpenButton.onclick=()=>openSalesPanel();
document.getElementById('adminBackToStore').onclick=closeAdminPage;
document.getElementById('adminBackToStore').textContent='← Voltar';
document.getElementById('adminRefresh').onclick=loadAdminDashboard;

document.getElementById('settingsToggleBtn').onclick=()=>{const box=document.getElementById('accountSettings');box.style.display=box.style.display==='none'?'block':'none';if(box.style.display==='none')mfaSettings.close();};
const profileForm = document.getElementById('profileForm');
const saveProfile = bindEmailFeedback(profileForm, emailPolicy, 'emailChange');
profileForm.onsubmit = async event => {
  event.preventDefault();
  const user = currentUser;
  if (!user) { toast('Entre na sua conta para alterar seus dados.'); return; }
  const full_name = document.getElementById('profileName').value.trim();
  const phone = normalizeWhatsApp(document.getElementById('profilePhone').value,true);
  if(phone===null){toast(whatsappError);return;}
  const address = document.getElementById('profileAddress').value.trim();
  const email = document.getElementById('profileEmail').value.trim().toLowerCase();
  if (full_name.length < 2) { toast('Informe seu nome completo.'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Informe um e-mail válido.'); return; }
  const changingEmail = email !== String(user.email || '').toLowerCase();
  await saveProfile(async () => {
    if(currentUser?.id!==user.id)return {kind:'cancelled'};
    const { data: saved, error } = await supa.from('profiles').update({
      full_name, phone, delivery_address: address, updated_at: new Date().toISOString(),
    }).eq('id',user.id).select('full_name,phone,delivery_address').single();
    if(currentUser?.id!==user.id)return {kind:'cancelled'};
    if(error || !saved)return {kind:'other'};
    profileRevision++;
    currentProfile = { ...currentProfile, ...saved };
    if(normalizeWhatsApp(document.getElementById('profilePhone').value,true)===phone) {
      document.getElementById('profilePhone').value=saved.phone??'';
    }
    document.getElementById('accountStatus').textContent = 'Olá, ' + full_name + '. Seus dados e pedidos estão vinculados a esta conta.';
    if (!changingEmail) return { kind: 'ok', message: 'Dados da conta atualizados.' };
    const { error: emailError } = await supa.auth.updateUser({ email });
    if (emailError) {
      const kind = emailErrorKind(emailError);
      if (kind !== 'other') return { kind };
      return { kind: 'other', message: 'Dados salvos, mas não foi possível solicitar a alteração do e-mail.' };
    }
    return { kind: 'ok', message: 'Dados salvos e alteração de e-mail solicitada. Confira as caixas de entrada e spam do e-mail novo e do atual para ver se há instruções de confirmação.' };
  }, 'Não foi possível salvar os dados agora. Tente novamente.');
};
document.getElementById('passwordForm').onsubmit=async e=>{
 e.preventDefault();const password=document.getElementById('newPassword').value;
 if(!isStrongPassword(password)){toast('Use pelo menos 8 caracteres, com maiúscula, minúscula, número e símbolo.');return;}
 const {error}=await supa.auth.updateUser({password});
 if(error){toast('Não foi possível atualizar a senha: '+error.message);return;}
 e.currentTarget.reset();toast('Senha atualizada com sucesso.');
};
document.getElementById('avatarForm').onsubmit=async e=>{
 e.preventDefault();if(!currentUser)return;
 const file=document.getElementById('profileAvatarFile').files[0];if(!file){toast('Escolha uma imagem primeiro.');return;}
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>2*1024*1024){toast('Use JPG, PNG ou WEBP de até 2 MB.');return;}
 const ext=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg',path=currentUser.id+'/avatar.'+ext;
 const {error:uploadError}=await supa.storage.from('profile-avatars').upload(path,file,{upsert:true,contentType:file.type});
 if(uploadError){toast('Não foi possível enviar a foto: '+uploadError.message);return;}
 const {data}=supa.storage.from('profile-avatars').getPublicUrl(path),avatar_url=data.publicUrl+'?v='+Date.now();
 const {error}=await supa.from('profiles').update({avatar_url,updated_at:new Date().toISOString()}).eq('id',currentUser.id);
 if(error){toast('Foto enviada, mas não foi possível salvar no perfil: '+error.message);return;}
 currentProfile={...(currentProfile||{}),avatar_url};document.getElementById('accountAvatar').innerHTML='<img src="'+escapeHtml(avatar_url)+'" alt="Foto de perfil">';e.currentTarget.reset();toast('Foto de perfil atualizada.');
};


async function initSupabase(){
  supa.auth.onAuthStateChange(event => {
    if (event === 'INITIAL_SESSION') return;
    setTimeout(async () => {
      try {
        const session = await refreshAuth();
        if (session && event === 'SIGNED_IN' && new URLSearchParams(location.search).get('vendas') === '1') {
          await openSalesPanel(true, session);
        }
      } catch (error) {
        console.error('Falha ao atualizar a sessão:', error);
      }
    }, 0);
  });
  if (recoveryReturn) {
    const callback = recoveryCallback;
    recoveryCallback = null;
    document.getElementById('accountLogin').style.display = 'none';

    if ('tokenHash' in callback) {
      recoveryStarting = false;
      if (callback.tokenHash) awaitRecoveryConfirmation(callback.tokenHash);
      else showRecoveryFailure();
      return;
    }

    showRecoveryView('Recuperar senha', 'Validando o link de recuperação…');
    const { code, flowId, errorCode, failed } = callback;
    let failure = errorCode;
    try {
      if (code && !failed && !errorCode) {
        const auth = getRecoveryClient();
        const options = flowId ? { flowId } : undefined;
        const { data, error } = await auth.exchangeCodeForSession(code, options);
        // The SDK emits PASSWORD_RECOVERY on this isolated client. Its
        // exchange result also identifies the verified recovery flow.
        if (!error && data?.redirectType === 'recovery' && data?.session?.user?.id) recoveryAuth = auth;
        else failure = error?.code;
      }
    } catch {
      // Unavailable storage or network. Never log the callback credentials.
    } finally {
      recoveryStarting = false;
    }

    if (recoveryAuth) await openNewPasswordForm(recoveryAuth);
    else showRecoveryFailure(failure);
    return;
  }
  const session = await refreshAuth();
  if (mfaChallenge.isOpen() || mfaEnrollmentUserId) return;
  signupConfirmation.initial();
  if(new URLSearchParams(location.search).get('vendas')==='1'){await openSalesPanel(true, session);return;}
  if(new URLSearchParams(location.search).get('admin')==='1') await openAdminPanel(true, session);
}


/* Interação frontal limitada: a fotografia permanece sempre voltada ao visitante. */
const epuStage=document.getElementById('epuStage');
const epuBottle=document.getElementById('epuBottle');
if(epuStage&&epuBottle){
 let dragging=false,startX=0,startY=0,baseY=0,baseX=0;
 const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
 const paint=(y,x)=>{epuBottle.style.transform='perspective(1000px) rotateY('+clamp(y,-17,17)+'deg) rotateX('+clamp(x,-2,2)+'deg) scale(1.015)';};
 epuStage.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button!==0)return;dragging=true;startX=e.clientX;startY=e.clientY;baseY=parseFloat(epuBottle.dataset.ry||'0');baseX=parseFloat(epuBottle.dataset.rx||'0');epuStage.classList.add('is-dragging');epuStage.setPointerCapture?.(e.pointerId);});
 epuStage.addEventListener('pointermove',e=>{if(!dragging)return;const y=clamp(baseY+(e.clientX-startX)*.24,-17,17),x=clamp(baseX-(e.clientY-startY)*.035,-2,2);epuBottle.dataset.ry=y;epuBottle.dataset.rx=x;paint(y,x);});
 const finish=()=>{if(!dragging)return;dragging=false;epuStage.classList.remove('is-dragging');};
 epuStage.addEventListener('pointerup',finish);epuStage.addEventListener('pointercancel',finish);epuStage.addEventListener('lostpointercapture',finish);
 epuStage.addEventListener('keydown',e=>{let y=parseFloat(epuBottle.dataset.ry||'0');if(e.key==='ArrowLeft')y=clamp(y-4,-17,17);else if(e.key==='ArrowRight')y=clamp(y+4,-17,17);else if(e.key==='Home')y=0;else return;e.preventDefault();epuBottle.dataset.ry=y;paint(y,parseFloat(epuBottle.dataset.rx||'0'));});
}

renderCategories();renderFilters();renderProducts();renderCountries();renderFavorites();saveCart(false);const initialCollection=collectionFromUrl();if(initialCollection){currentCollection=initialCollection;renderCollection();}loadProducts().catch(error=>console.error('Falha ao carregar catálogo:',error));initSupabase().catch(error=>console.error('Falha na inicialização:',error));
