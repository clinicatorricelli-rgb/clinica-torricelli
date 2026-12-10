// Código de confirmação pelo WhatsApp (cadastro e recuperação de senha), pedido do usuário em
// 08/12/2026. Quem gera e confere o código é o Supabase Auth: ele chama esta rota pelo gancho
// "Send SMS" (assinado no padrão Standard Webhooks, segredo SEND_CODE_HOOK_SECRET no formato
// v1,whsec_...). Aqui só se confere a assinatura e se envia o modelo de autenticação aprovado
// pela Meta, pelo número da clínica. Nada é gravado e nada é registrado: nem o código, nem o número.
// O Auth espera no máximo 5 s; com 429 ou 503 e o cabeçalho retry-after, ele tenta de novo
// depois de 2 s (a 360dialog desta conta recusa envios muito próximos: "retry in 2 seconds").
import {sendTemplate} from './owner-whatsapp.mjs';
import {boundedBody, verifySignedBody} from './resend-webhook.mjs';

export const CODE_TEMPLATE = 'clinica_codigo_verificacao';
// Celular do Brasil: 55 + DDD + 9 + 8 dígitos (a mesma regra da trava do cadastro).
const MOBILE = /^55[1-9][1-9]9\d{8}$/;
const headers = {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'};
const reply = (status, body = {}, extra = {}) => new Response(JSON.stringify(body), {status, headers: {...headers, ...extra}});
const fail = (status, message, extra) => reply(status, {error: {http_code: status, message}}, extra);

// O código vai no texto e no botão "Copiar código" (a Meta exige os dois).
export function buildCodeMessage(code) {
 if (!/^\d{4,10}$/.test(String(code ?? ''))) throw new Error('invalid_code');
 return {template: CODE_TEMPLATE, params: [code], buttons: [{type: 'button', sub_type: 'url', index: '0', parameters: [{type: 'text', text: code}]}]};
}

export function createSendCodeHandler({secret, whatsappKey, fetchImpl = fetch, now = Date.now, log = () => {}}) {
 return async function handle(request) {
  if (request.method !== 'POST') return fail(405, 'Method not allowed');
  if (!secret || !whatsappKey) return fail(500, 'Envio de código pelo WhatsApp indisponível no momento. Tente pelo e-mail.');
  let payload;
  try {
   const raw = await boundedBody(request);
   // O segredo do Supabase vem como "v1,whsec_..."; a parte "whsec_..." é a chave.
   const {body} = await verifySignedBody(raw, request.headers, String(secret).replace(/^v1,/, ''), {now, headerPrefix: 'webhook'});
   payload = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(body));
  } catch {
   return fail(401, 'Invalid webhook');
  }
  const phone = String(payload?.user?.phone ?? '').replace(/\D/g, '');
  let message;
  try { message = buildCodeMessage(String(payload?.sms?.otp ?? '')); } catch { return fail(400, 'Código inválido.'); }
  if (!MOBILE.test(phone)) return fail(400, 'Use um celular do Brasil com DDD.');
  const result = await sendTemplate(`+${phone}`, message, whatsappKey, fetchImpl, {timeoutMs: 3500});
  if (result.outcome === 'accepted') return reply(200, {});
  // Só o código do erro do provedor (sem número de telefone nem o código enviado).
  log(`send-code ${result.code}`);
  if (/^http_429/.test(result.code || '')) return fail(429, 'Muitos envios agora. Tente de novo em alguns segundos.', {'retry-after': '2'});
  return fail(500, 'Não foi possível enviar o código pelo WhatsApp agora. Tente de novo em alguns minutos.');
 };
}
