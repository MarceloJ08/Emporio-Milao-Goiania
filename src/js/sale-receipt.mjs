import { salesPaymentStatus } from './sales-feedback.mjs';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Sao_Paulo',
});
const paymentMethods = new Map([
  ['pix', 'Pix'], ['dinheiro', 'Dinheiro'], ['cartao_entrega', 'Cartão na entrega'],
]);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function pair(list, label, value, className) {
  const row = element('div', null, className);
  row.append(element('dt', label), element('dd', value));
  list.append(row);
}

function renderReceipt(order) {
  const paper = element('article', null, 'receipt');
  paper.id = 'customerReceipt';

  const brand = element('header', null, 'receipt-brand');
  const logo = element('img', null, 'receipt-logo');
  logo.src = new URL('../images/emporio-milao-logo.svg', import.meta.url).href;
  logo.alt = 'Empório Milão';
  logo.width = 1000;
  logo.height = 314;
  const address = element('address');
  address.append(element('strong', 'EMPORIO MILAO'), element('p', 'CNPJ: 39.821.358/0002-00'),
    element('p', 'Rua C 247, 308'), element('p', 'Goiânia/GO'));
  brand.append(logo, address);
  paper.append(brand);

  const heading = element('header', null, 'receipt-heading');
  heading.append(element('h2', 'Comprovante de venda'));
  if (order.status === 'cancelled') heading.append(element('strong', 'PEDIDO CANCELADO', 'cancelled'));
  paper.append(heading);

  const details = element('dl', null, 'receipt-details');
  pair(details, 'Pedido', order.id, 'receipt-id');
  pair(details, 'Data', dateTime.format(new Date(order.created_at)));
  pair(details, 'Cliente', order.customer_name);
  if (order.seller_name) pair(details, 'Atendente', order.seller_name);
  pair(details, 'Unidade', order.store_locations?.name || 'Goiânia');
  paper.append(details);

  const items = element('section', null, 'receipt-items');
  items.append(element('h3', 'Itens'));
  for (const item of order.order_items) {
    const product = element('div', null, 'receipt-item');
    const amounts = element('div', null, 'item-amounts');
    amounts.append(element('span', item.quantity + ' × ' + money.format(item.unit_price)),
      element('span', money.format(item.quantity * item.unit_price)));
    product.append(element('b', item.product_name), amounts);
    items.append(product);
  }
  paper.append(items);

  const amounts = element('dl', null, 'receipt-totals');
  pair(amounts, 'Subtotal', money.format(order.subtotal_amount));
  pair(amounts, 'Descontos', money.format(order.discount_amount));
  pair(amounts, 'Total', money.format(order.total_amount), 'receipt-total');
  const payment = element('dl', null, 'receipt-payment');
  const method = paymentMethods.get(order.payment_method);
  if (method) pair(payment, 'Pagamento', method);
  pair(payment, 'Status', salesPaymentStatus(order.payment_status));
  paper.append(amounts, payment, element('footer', 'Cupom não fiscal'));
  return paper;
}

export async function printSaleReceipt(client, sellerId, orderId, isActive) {
  const { data: order, error } = await client.from('orders')
    .select('id,customer_name,created_at,status,payment_status,payment_method,seller_name,subtotal_amount,discount_amount,total_amount,store_locations(name),order_items(product_name,quantity,unit_price)')
    .eq('id', orderId).eq('seller_user_id', sellerId).single();
  if (error || !order) throw new Error('Cupom indisponível');
  if (!isActive()) return;

  const receipt = renderReceipt(order);
  document.getElementById(receipt.id)?.remove();
  document.body.append(receipt);
  const logo = receipt.querySelector('.receipt-logo');
  try { await logo.decode(); } catch { logo.remove(); }
  if (!isActive() || !receipt.isConnected) {
    receipt.remove();
    return;
  }
  window.addEventListener('afterprint', () => receipt.remove(), { once: true });
  window.print();
}
