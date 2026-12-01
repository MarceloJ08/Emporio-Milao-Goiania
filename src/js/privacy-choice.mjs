const key = 'milao_privacy_preferences_v1';
let choice = null;
try {
  const saved = localStorage.getItem(key);
  if (saved === 'allow' || saved === 'deny') choice = saved;
} catch {}

export function allowsSommelierMetrics() {
  return choice === 'allow';
}

const banner = document.getElementById('privacy-choice');
const dialog = document.getElementById('privacy-settings');

if (banner && dialog) {
  const toggle = dialog.querySelector('input');
  const openSettings = () => {
    toggle.checked = allowsSommelierMetrics();
    if (!dialog.open) dialog.showModal();
  };
  const save = allowed => {
    choice = allowed ? 'allow' : 'deny';
    try { localStorage.setItem(key, choice); } catch {}
    banner.hidden = true;
    if (dialog.open) dialog.close();
    document.getElementById('privacy-choice-status').textContent = 'Preferências de privacidade atualizadas.';
  };

  banner.hidden = choice !== null;
  banner.querySelector('[data-privacy-accept]').addEventListener('click', () => save(true));
  banner.querySelector('[data-privacy-reject]').addEventListener('click', () => save(false));
  document.getElementById('manage-privacy').addEventListener('click', openSettings);
  dialog.querySelector('[data-privacy-close]').addEventListener('click', () => dialog.close());
  dialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    save(toggle.checked);
  });
}
