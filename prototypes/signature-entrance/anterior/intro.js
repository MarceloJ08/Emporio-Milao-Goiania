const root = document.documentElement;
const boot = window.signatureEntrance;
const stage = document.querySelector('.intro-stage');
const photo = stage.querySelector('.intro-poster img');
const world = stage.querySelector('.intro-world');
const signature = stage.querySelector('.intro-wordmark img');
const storefront = document.getElementById('storefront');
const artDirection = matchMedia('(max-aspect-ratio: 4/5)');
const heroImages = Array.from(storefront.querySelectorAll('.cellar-gallery img'));
const menuButton = storefront.querySelector('#mobileMenuToggle');
const menu = storefront.querySelector('#siteLinks');
const duration = 2.72;
const targetFinish = 3100;
const maximumPlaybackRate = 1.2;

menuButton.addEventListener('click', () => {
  menuButton.setAttribute('aria-expanded', String(menu.classList.toggle('open')));
});

function prepareGeometry(isPortrait) {
  const { clientWidth: width, clientHeight: height } = stage;
  const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
  const photoWidth = photo.naturalWidth * scale;
  const photoHeight = photo.naturalHeight * scale;
  const photoLeft = (width - photoWidth) / 2;
  const photoTop = (height - photoHeight) / 2;
  const jambWidth = photoWidth * (isPortrait ? .04 : .055);
  const headHeight = isPortrait ? photoHeight * .031 : 0;
  const hingeLeft = photoLeft + jambWidth;
  const seam = width / 2;
  const bladeTop = photoTop + headHeight;
  const logoWidth = isPortrait ? Math.min(width * .74, 520) : Math.min(width * .42, height * .94, 645);
  const perspective = Math.max(width * .92, height * .86, 590);

  const dimensions = {
    'photo-width': photoWidth,
    'photo-height': photoHeight,
    'photo-left': photoLeft,
    'photo-top': photoTop,
    'jamb-width': jambWidth,
    'head-height': headHeight,
    'hinge-left': hingeLeft,
    'hinge-right': width - hingeLeft,
    seam,
    'blade-top': bladeTop,
    'blade-height': photoHeight - headHeight,
    'blade-width': seam - hingeLeft,
    'logo-width': logoWidth,
    'logo-top': height * (isPortrait ? .375 : .39) - bladeTop,
    perspective
  };

  for (const [name, value] of Object.entries(dimensions)) {
    stage.style.setProperty('--' + name, value + 'px');
  }

  return perspective;
}

async function playEntrance() {
  if (!boot || root.dataset.signature !== 'waiting') return;
  const { gsap } = window;
  const { finish, startedAt, hardLimit } = boot;

  const gradientMask = 'linear-gradient(90deg, #000, transparent)';
  const supportsMask = CSS.supports('mask-image', gradientMask) || CSS.supports('-webkit-mask-image', gradientMask);
  if (!gsap?.timeline || !CSS.supports('transform-style', 'preserve-3d') || !supportsMask) {
    finish('unsupported');
    return;
  }

  storefront.inert = true;
  const initialPortrait = artDirection.matches;
  let resize;
  let timeline;
  let readinessTimer;

  document.addEventListener('signature:finished', () => {
    clearTimeout(readinessTimer);
    timeline?.kill();
    resize?.disconnect();
    artDirection.removeEventListener('change', onArtDirectionChange);
  }, { once: true });

  function onArtDirectionChange() {
    finish('orientation-change');
  }

  artDirection.addEventListener('change', onArtDirectionChange);
  const firstFold = Promise.race([
    Promise.allSettled(heroImages.map((image) => image.decode())),
    new Promise((resolve) => { readinessTimer = setTimeout(resolve, 850); })
  ]).finally(() => clearTimeout(readinessTimer));

  try {
    await Promise.all([photo.decode(), signature.decode()]);
  } catch {
    finish('resource-error');
    return;
  }

  if (root.dataset.signature !== 'waiting') return;
  const elapsed = performance.now() - startedAt;
  const minimumPlaybackTime = duration * 1000 / maximumPlaybackRate;
  if (elapsed > hardLimit - minimumPlaybackTime - 100) {
    finish('slow-assets');
    return;
  }

  stage.style.setProperty('--texture', 'url("' + photo.currentSrc + '")');
  const perspective = prepareGeometry(initialPortrait);
  if ('ResizeObserver' in window) {
    resize = new ResizeObserver(() => prepareGeometry(initialPortrait));
    resize.observe(stage);
  }

  const left = stage.querySelector('.intro-door-left');
  const right = stage.querySelector('.intro-door-right');
  const wordmarks = stage.querySelectorAll('.intro-wordmark');
  const beams = stage.querySelectorAll('.intro-glint-beam');
  const amber = stage.querySelector('.intro-amber');
  const shade = stage.querySelector('.intro-room-shade');

  gsap.set(beams, { xPercent: -100, opacity: 0 });
  gsap.set(amber, { scaleX: .045, opacity: 0 });
  gsap.set(shade, { opacity: 1 });
  timeline = gsap.timeline({
    paused: true,
    onComplete: () => finish('complete')
  });

  timeline
    .addLabel('signature', .12)
    .to(wordmarks, { '--ink-edge': '110%', duration: .92, ease: 'sine.inOut' }, 'signature')
    .to(beams, { xPercent: 100, duration: .92, ease: 'sine.inOut' }, .49)
    .to(beams, { opacity: .67, duration: .22, ease: 'sine.out' }, .57)
    .to(beams, { opacity: 0, duration: .46, ease: 'sine.in' }, 1.01)
    .addLabel('ready', 1.15)
    .addPause('ready', () => {
      firstFold.then(() => {
        if (root.dataset.signature === 'playing') timeline.play();
      });
    })
    .to(amber, { opacity: .89, scaleX: .73, duration: .32, ease: 'sine.out' }, 'ready')
    .addLabel('open', 1.32)
    .to(left, { rotationY: 82, duration: 1.28, ease: 'power2.inOut' }, 'open')
    .to(right, { rotationY: -82, duration: 1.28, ease: 'power2.inOut' }, 'open')
    .to(world, { z: perspective * .34, duration: 1.37, ease: 'power2.inOut' }, 'open+=.03')
    .to(amber, { opacity: 0, scaleX: 1.25, duration: .67, ease: 'sine.inOut' }, 1.55)
    .to(shade, { opacity: 0, duration: .8, ease: 'sine.inOut' }, 1.67)
    .to(stage, { opacity: 0, duration: .17, ease: 'sine.in' }, 2.55);

  root.dataset.signature = 'playing';
  performance.mark('signature:playing');
  const playbackRate = Math.min(maximumPlaybackRate, Math.max(1, duration * 1000 / (targetFinish - elapsed)));
  timeline.timeScale(playbackRate).play();
}

playEntrance().catch(() => boot?.finish('animation-error'));
