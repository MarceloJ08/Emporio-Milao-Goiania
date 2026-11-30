import { prepareFilm } from './film.js';

const root = document.documentElement;
const boot = window.signatureEntrance;
const stage = document.querySelector('.intro-stage');
const storefront = document.getElementById('storefront');
const canvas = stage.querySelector('canvas');
const menu = storefront.querySelector('#siteLinks');
const menuButton = storefront.querySelector('#mobileMenuToggle');
menuButton.addEventListener('click', () => {
  menuButton.setAttribute('aria-expanded', String(menu.classList.toggle('open')));
});

// A responsive picture can switch candidates between decode() and the first layout.
async function decodeForScene(image, signal) {
  try {
    await image.decode();
  } catch (error) {
    signal.throwIfAborted();
    if (image.complete && image.currentSrc && !image.naturalWidth) throw error;
    await new Promise(resolve => requestAnimationFrame(resolve));
    signal.throwIfAborted();
    await image.decode();
  }
}

async function playEntrance() {
  if (!boot || root.dataset.signature !== 'waiting') return;
  if (!window.gsap?.timeline) return boot.finish('unsupported');
  const photo = stage.querySelector('picture img');
  const mark = storefront.querySelector('.emporio-brand-image');
  const room = storefront.querySelector('.cellar-gallery-light');
  const session = new AbortController();
  const { signal } = session;
  const portrait = matchMedia('(max-aspect-ratio: 4/5)');
  const initialWidth = stage.clientWidth, initialHeight = stage.clientHeight;
  let timeline;
  storefront.inert = true;
  document.addEventListener('signature:finished', () => {
    timeline?.kill();
    session.abort();
    storefront.style.removeProperty('transform');
  }, {once:true});
  canvas.addEventListener('webglcontextlost', () => boot.finish('graphics-lost'), {signal});
  portrait.addEventListener('change', () => boot.finish('orientation-change'), {signal});
  window.addEventListener('resize', () => {
    if (Math.abs(stage.clientWidth-initialWidth)>1 || Math.abs(stage.clientHeight-initialHeight)>1) boot.finish('viewport-change');
  }, {signal});

  let posterReady;
  try {
    const paintedPoster = decodeForScene(photo,signal).then(() => new Promise(resolve => requestAnimationFrame(() => {
      posterReady = performance.now();
      if (!signal.aborted) performance.mark('signature:poster');
      resolve();
    })));
    await Promise.all([
      paintedPoster, decodeForScene(mark,signal), decodeForScene(room,signal),
      storefront.querySelector('.cellar-gallery-dark').decode().catch(() => {})
    ]);
  } catch {
    return boot.finish('resource-error');
  }
  if (signal.aborted) return;
  performance.mark('signature:decoded');
  const {render, warm} = await prepareFilm(canvas,photo,mark,room,portrait.matches,signal);
  if (signal.aborted) return;
  const state = {exposure:0,reflection:-.55,left:0,right:0,approach:0,crossing:0};
  const channels = Object.keys(state);
  const previous = {};
  let oldScale;
  const frame = () => {
    if (channels.every(key => previous[key] === state[key])) return;
    Object.assign(previous,state);
    const scale = render(state).toFixed(6);
    if (scale !== oldScale) storefront.style.transform = 'scale('+scale+')';
    oldScale = scale;
  };
  frame();
  await warm();
  if (signal.aborted) return;
  performance.mark('signature:prepared');
  // Present the already-closed leaves before setting the clock in motion. The GPU
  // fence covers our own drawing; it does not cover the browser compositor.
  root.dataset.signature = 'primed';
  let lastPresentation = 0;
  let consecutive = 0;
  const primedAt = performance.now();
  while (!signal.aborted && performance.now()-primedAt < 650) {
    render(state);
    const now = await new Promise(resolve => requestAnimationFrame(resolve));
    consecutive = now-lastPresentation < 38 ? consecutive+1 : 0;
    lastPresentation = now;
    if (consecutive >= 3 && now-primedAt >= 120) break;
  }
  if (signal.aborted) return;
  // Count the poster toward the opening hold, preserving 200 ms after the handoff.
  const held = Math.min(.85, (performance.now()-posterReady)/1000);
  const remainingMs = (5.2-held)*1000;
  if (performance.now()-boot.startedAt + remainingMs + 250 > boot.hardLimit) return boot.finish('slow-assets');

  timeline = gsap.timeline({id:'signature-entrance',paused:true,
    onUpdate:frame,onComplete:() => boot.finish('complete')});
  timeline.addLabel('assinatura',1.05)
    .to(state,{exposure:1,duration:1.31,ease:'sine.inOut'},'assinatura')
    .to(state,{reflection:1.45,duration:1.32,ease:'sine.inOut'},'assinatura+=.32')
    .addLabel('dobradicas',2.64)
    .to(state,{left:64,duration:2.31,ease:'sine.inOut'},'dobradicas')
    .to(state,{right:63.6,duration:2.28,ease:'sine.inOut'},'dobradicas+=.056')
    .addLabel('travessia',2.79)
    .to(state,{approach:.24,duration:2.01,ease:'sine.inOut'},'travessia')
    .to(state,{crossing:.76,duration:1.02,ease:'sine.inOut'},4.18);
  root.dataset.signature = 'playing';
  performance.mark('signature:playing');
  timeline.play(held);
}

playEntrance().catch(error => {
  if (document.documentElement.dataset.signature) {
    const reason = ['graphics-unavailable','shader-unavailable','texture-unavailable'].includes(error.message)
      ? error.message : 'animation-error';
    boot?.finish(reason);
  }
});
