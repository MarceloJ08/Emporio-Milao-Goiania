export function mountDiscountPins(panel, supa) {
  panel.innerHTML = '<section class="admin-section"><h2>PINs de desconto</h2>' +
    '<p>Crie códigos para autorizar descontos acima de 3% e desative os que não devem mais ser usados.</p>' +
    '<form class="admin-form"><div class="admin-form-grid"><label>Identificação do PIN<input name="label" maxlength="80" required></label></div>' +
    '<button type="submit" class="admin-primary">Gerar PIN</button></form>' +
    '<div class="admin-order-card" id="newDiscountPin" hidden><b>PIN gerado</b>' +
    '<p>Copie o código agora. Ele só é exibido nesta etapa.</p><p><code data-pin-value></code></p>' +
    '<button type="button" class="admin-secondary" data-hide-pin>Ocultar código</button></div>' +
    '<p role="status" data-pin-status></p><div data-pin-list></div></section>';
  const form = panel.querySelector('form');
  const secret = panel.querySelector('#newDiscountPin');
  const value = secret.querySelector('[data-pin-value]');
  const list = panel.querySelector('[data-pin-list]');
  const status = panel.querySelector('[data-pin-status]');
  const clear = () => { value.textContent = ''; secret.hidden = true; };
  secret.querySelector('[data-hide-pin]').onclick = clear;
  let listRequest = 0;

  async function load() {
    const request = ++listRequest;
    try {
      const { data, error } = await supa.rpc('admin_list_discount_pins');
      if (request !== listRequest || !panel.isConnected) return;
      if (error || !Array.isArray(data)) throw new Error();
      const rows = data.map(record => {
        const row = document.createElement('article');
        row.className = 'admin-order-card';
        const title = document.createElement('b');
        title.textContent = record.label;
        const badge = document.createElement('p');
        badge.textContent = record.disabled_at ? 'Desativado' : 'Ativo';
        badge.className = 'admin-pill';
        const head = document.createElement('div');
        head.className = 'admin-order-head';
        head.append(title, badge);
        row.append(head);
        if (!record.disabled_at) {
          const disable = document.createElement('button');
          disable.type = 'button';
          disable.className = 'admin-secondary';
          disable.textContent = 'Desativar PIN';
          disable.setAttribute('aria-label', 'Desativar PIN ' + record.label);
          disable.onclick = async () => {
            if (disable.disabled || !window.confirm('Desativar este PIN imediatamente?')) return;
            disable.disabled = true;
            clear();
            try {
              const { data, error } = await supa.rpc('admin_disable_discount_pin', {p_id: record.id});
              if (error) throw new Error();
              status.textContent = data ? 'PIN desativado.' : 'O PIN já está desativado ou indisponível.';
              await load();
            } catch {
              status.textContent = 'Não foi possível desativar o PIN. Confira a lista antes de tentar novamente.';
            } finally {
              disable.disabled = false;
            }
          };
          row.append(disable);
        }
        return row;
      });
      if (!rows.length) {
        const empty = document.createElement('p');
        empty.textContent = 'Nenhum PIN cadastrado.';
        rows.push(empty);
      }
      list.replaceChildren(...rows);
    } catch {
      if (request === listRequest && panel.isConnected) {
        list.textContent = 'Não foi possível carregar os PINs.';
      }
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    const label = form.elements.label.value.trim();
    if (!label) { status.textContent = 'Informe uma identificação.'; return; }
    clear();
    button.disabled = true;
    try {
      const {data, error} = await supa.rpc('admin_create_discount_pin', {p_label:label});
      if (error || typeof data !== 'string' || !/^\d{16}$/.test(data)) throw new Error();
      form.reset();
      if (panel.isConnected && !panel.hidden) {
        value.textContent = data;
        secret.hidden = false;
        status.textContent = 'PIN criado.';
        secret.querySelector('button').focus();
      }
      await load();
    } catch {
      status.textContent = 'Não foi possível confirmar a criação. Confira a lista antes de tentar novamente.';
    } finally {
      button.disabled = false;
    }
  };
  return { load, clear };
}

window.addEventListener('pagehide', () => {
  const box = document.getElementById('newDiscountPin');
  if (box) {
    box.querySelector('[data-pin-value]').textContent = '';
    box.hidden = true;
  }
});

