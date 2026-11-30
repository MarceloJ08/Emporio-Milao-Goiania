(() => {
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const startedAt = performance.now();
  const hardLimit = 8000;

  if (location.search || !['/', '/index.html'].includes(location.pathname)) return;
  if (motion.matches || location.hash) {
    root.dataset.signatureOutcome = motion.matches ? 'reduced-motion' : 'anchor';
    return;
  }

  let timer;
  const listeners = new AbortController();

  function finish(reason) {
    if (!root.dataset.signature) return;

    const intro = document.getElementById('signature-intro');
    const moveFocus = intro?.contains(document.activeElement);
    const storefront = document.getElementById('storefront');

    clearTimeout(timer);
    listeners.abort();
    delete root.dataset.signature;
    root.dataset.signatureOutcome = reason;
    if (storefront) storefront.inert = false;
    if (moveFocus) document.getElementById('cellarOpeningTitle')?.focus({ preventScroll: true });

    performance.mark('signature:home-visible');
    document.dispatchEvent(new Event('signature:finished'));
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-signature-skip]')) finish('skip');
  }, { signal: listeners.signal });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && root.dataset.signature) {
      event.preventDefault();
      finish('skip');
    }
  }, { signal: listeners.signal });
  document.addEventListener('focusin', (event) => {
    if (event.target.closest('#storefront')) document.querySelector('[data-signature-skip]')?.focus();
  }, { signal: listeners.signal });
  document.addEventListener('error', (event) => {
    if (event.target.matches?.('[data-signature-resource]')) finish('resource-error');
  }, { capture: true, signal: listeners.signal });
  motion.addEventListener('change', () => {
    if (motion.matches) finish('reduced-motion');
  }, { signal: listeners.signal });
  window.addEventListener('pagehide', () => finish('page-hide'), { signal: listeners.signal });

  timer = setTimeout(() => finish('timeout'), hardLimit);
  window.signatureEntrance = { finish, startedAt, hardLimit };
  root.dataset.signature = 'waiting';
  performance.mark('signature:waiting');
})();
