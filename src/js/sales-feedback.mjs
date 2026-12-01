const orderStatuses = new Map([
  ['received', 'Recebido'], ['confirmed', 'Confirmado'], ['preparing', 'Em preparação'],
  ['out_for_delivery', 'Saiu para entrega'], ['completed', 'Concluído'], ['cancelled', 'CANCELADO'],
]);

const paymentStatuses = new Map([
  ['pending', 'Pendente'], ['paid', 'Pago'], ['failed', 'Falhou'], ['refunded', 'Estornado'],
]);

export const salesOrderStatus = status => orderStatuses.get(status) ?? 'Não informado';
export const salesPaymentStatus = status => paymentStatuses.get(status) ?? 'Não informado';

const discountMessages = new Map([
  ['Informe a senha de autorização para desconto acima de 3%.', 'Informe o PIN para autorizar o desconto.'],
  ['Senha de autorização inválida para desconto acima de 3%.', 'Não foi possível autorizar o desconto. Confira o PIN ou peça ajuda à administração.'],
  ['Selecione uma assistente válida.', 'Selecione uma assistente válida.'],
]);

const pinRejections = new Map([
  ['DISCOUNT_PIN_INVALID', 'Não foi possível autorizar o desconto. Confira o PIN ou peça ajuda à administração.'],
  ['DISCOUNT_PIN_LOCKED', 'O PIN está temporariamente bloqueado. Aguarde ou procure a administração.'],
  ['DISCOUNT_PIN_ROTATION_REQUIRED', 'A administração precisa configurar o PIN de descontos especiais.'],
  ['DISCOUNT_SALE_REJECTED', 'Confira os dados da venda, os produtos e o desconto antes de tentar novamente.'],
]);

const orderIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function saleRegistrationOutcome(result = {}) {
  const { data, error, status } = result ?? {};
  if (!error && typeof data === 'string' && orderIdPattern.test(data)) return { orderId: data };
  const problem = error ?? data;
  const code = String(problem?.code ?? '');
  const message = typeof problem?.message === 'string' ? problem.message : '';
  const checkHistory = 'Confira o histórico da assistente antes de tentar novamente.';
  if (status === 0 || /failed to fetch|networkerror|network request failed|load failed|failed to load|aborterror|timeouterror/i.test(message + ' ' + (problem?.name ?? ''))) {
    return { uncertain: true, message: 'A conexão falhou e não foi possível confirmar o registro da venda. ' + checkHistory };
  }
  if (code === '42501' || status === 401 || status === 403) {
    return { uncertain: false, message: 'Sua sessão não está autorizada a registrar a venda. Confira seu acesso.' };
  }
  if (code === 'SALE_TERMINAL_OUTDATED' || code === 'SALE_OPERATION_REQUIRED' || code === 'PGRST202') {
    return { uncertain: false, message: 'Atualize o terminal de vendas antes de registrar novamente.' };
  }
  if (code === 'SALE_OPERATION_CONFLICT') {
    return { uncertain: true, showHistory: true, message: 'Esta operação já está vinculada a outros dados. Confira o histórico da assistente e procure a administração.' };
  }
  if (pinRejections.has(code)) return { uncertain: false, message: pinRejections.get(code) };
  if (code === 'P0001' && discountMessages.has(message)) return { uncertain: false, message: discountMessages.get(message) };
  if (/^(22|23)[0-9A-Z]{3}$/.test(code)) {
    return { uncertain: false, message: 'Confira os dados da venda, os produtos e o desconto antes de tentar novamente.' };
  }
  if (status >= 500) {
    return { uncertain: true, message: 'O servidor não confirmou o registro da venda. ' + checkHistory };
  }
  return { uncertain: true, message: 'Não foi possível confirmar o registro da venda. ' + checkHistory };
}
