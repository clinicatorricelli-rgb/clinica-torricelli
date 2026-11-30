// E-mails de segurança do painel: confirmar o pedido para refazer o autenticador, avisar os
// outros administradores e avisar quando o autenticador foi refeito. Destinatários e dados vêm
// do banco (private.prepare_security_email); o link de confirmação só existe neste e-mail.

const SITE_ORIGIN = 'https://clinicatorricelli.com.br';
const SENDER = 'Clínica Torricelli <acesso@clinicatorricelli.com.br>';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const EMAIL = /^[^\s@<>\r\n,;]+@[^\s@<>\r\n,;]+$/;
const TOKEN = /^[0-9a-f]{64}$/;
const KINDS = new Set(['mfa_confirm', 'mfa_requested', 'mfa_done']);
const tz = 'America/Sao_Paulo';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const whenText = iso => {
 const d = new Date(iso);
 const day = new Intl.DateTimeFormat('pt-BR', {timeZone: tz, weekday: 'long', day: '2-digit', month: '2-digit'}).format(d);
 const time = new Intl.DateTimeFormat('pt-BR', {timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(d);
 return `${day}, às ${time}`;
};
const clean = (v, max = 120) => String(v ?? '').replace(/[\r\n\t<>]+/g, ' ').trim().slice(0, max);

export function buildSecurityEmail(job) {
 if (!job || !UUID.test(job.id || '') || !KINDS.has(job.kind) || !Array.isArray(job.to) || !job.to.length || job.to.length > 10 ||
  !job.to.every(t => typeof t === 'string' && EMAIL.test(t)) || !job.facts) throw new Error('invalid_private_job');
 const f = job.facts, who = clean(f.name) || 'Administrador', whoEmail = clean(f.email, 254);
 const panel = `${SITE_ORIGIN}/?view=admin`;
 let subject, paragraphs, button;
 if (job.kind === 'mfa_confirm') {
  if (!TOKEN.test(job.token || '')) throw new Error('invalid_private_job');
  subject = 'Confirme: refazer o autenticador do painel';
  paragraphs = [
   'Recebemos um pedido para refazer o autenticador da sua conta no painel da Clínica Torricelli (troca ou perda de celular).',
   'Se foi você, confirme pelo botão abaixo. O link vale por 1 hora.',
   'Depois da confirmação, o autenticador antigo é desligado em 24 horas, ou antes, se outro administrador aprovar no painel. Os outros administradores recebem um aviso.',
   'Se não foi você, ignore este e-mail e troque a senha do site.',
  ];
  button = ['Confirmar pedido', `${SITE_ORIGIN}/?mfa_reset=${job.token}`];
 } else if (job.kind === 'mfa_requested') {
  if (Number.isNaN(Date.parse(f.eligible_at))) throw new Error('invalid_private_job');
  subject = `Pedido para refazer o autenticador de ${who}`;
  paragraphs = [
   `${who}${whoEmail ? ` (${whoEmail})` : ''} pediu para refazer o autenticador do painel e confirmou pelo e-mail.`,
   `Se ninguém fizer nada, o autenticador antigo será desligado ${whenText(f.eligible_at)}.`,
   'Se você reconhece o pedido (por exemplo, troca de celular), aprove no painel para liberar na hora.',
   'Se não reconhece, cancele no painel e avise a pessoa: alguém pode estar com a senha e o e-mail dela.',
  ];
  button = ['Abrir o painel', panel];
 } else {
  subject = `Autenticador refeito: ${who}`;
  paragraphs = [
   `O autenticador do painel de ${who} foi desligado${f.done_at && !Number.isNaN(Date.parse(f.done_at)) ? ` ${whenText(f.done_at)}` : ''}.`,
   'No próximo acesso, a pessoa configura o aplicativo autenticador de novo.',
   'Se você não reconhece essa troca, troque a senha do site e procure o suporte.',
  ];
  button = ['Abrir o painel', panel];
 }
 const text = `${paragraphs.join('\n\n')}\n\n${button[0]}: ${button[1]}\n\nClínica Torricelli`;
 const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body style="font-family:Arial,Helvetica,sans-serif;color:#3b2a22;line-height:1.5">`
  + paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('')
  + `<p><a href="${escapeHtml(button[1])}" style="display:inline-block;background:#4a240e;color:#ffffff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:bold">${escapeHtml(button[0])}</a></p>`
  + '<p style="color:#8a5a26">Clínica Torricelli</p></body></html>';
 return {from: SENDER, to: job.to, subject, html, text};
}

export async function sendSecurityEmail(job, payload, key, fetchImpl) {
 try {
  const response = await fetchImpl('https://api.resend.com/emails', {
   method: 'POST',
   headers: {'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `security-email/${job.id}`},
   body: JSON.stringify(payload),
   signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return {outcome: response.status === 429 || response.status === 409 || response.status >= 500 ? 'retry' : 'failed', providerId: null, code: `http_${response.status}`};
  const result = await response.json().catch(() => null);
  if (!UUID.test(result?.id || '')) return {outcome: 'retry', providerId: null, code: 'invalid_provider_response'};
  return {outcome: 'accepted', providerId: result.id, code: null};
 } catch {
  return {outcome: 'retry', providerId: null, code: 'provider_network'};
 }
}

export async function processSecurityEmails({db, resendKey, fetchImpl = fetch, limit = 3}) {
 let last = 'idle';
 for (let i = 0; i < limit; i++) {
  const job = await db.prepareSecurityEmail();
  if (!job) break;
  if (job.skip) { last = 'skipped'; continue; }
  let payload;
  try { payload = buildSecurityEmail(job); } catch { await db.finishSecurityEmail(job.id, 'failed', null, 'invalid_private_job'); last = 'failed'; continue; }
  const result = await sendSecurityEmail(job, payload, resendKey, fetchImpl);
  await db.finishSecurityEmail(job.id, result.outcome, result.providerId, result.code);
  last = result.outcome;
  if (result.outcome !== 'accepted') break;
 }
 return last;
}
