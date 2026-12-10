import test from 'node:test';import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {createSendCodeHandler,buildCodeMessage,CODE_TEMPLATE} from '../supabase/functions/_shared/send-code.mjs';
import {createAvailabilityEmailHandler} from '../supabase/functions/_shared/availability-email.mjs';
// Código de confirmação do cadastro pelo WhatsApp: assinatura do Supabase Auth, modelo da Meta
// com o código no texto e no botão, recusa de número de fora e repetição quando a 360dialog pede.
// Números e chaves fictícios; nada sai para a rede.
const key=randomBytes(32).toString('base64');
const SECRET=`v1,whsec_${key}`;
const NOW=1_800_000_000_000;
function signed(payload,{secret=key,ts=Math.floor(NOW/1000),id='msg_teste-1'}={}){
 const body=JSON.stringify(payload);
 const sig=createHmac('sha256',Buffer.from(secret,'base64')).update(`${id}.${ts}.${body}`).digest('base64');
 return new Request('https://exemplo.test/functions/v1/availability-email/send-code',{method:'POST',body,headers:{'content-type':'application/json','webhook-id':id,'webhook-timestamp':String(ts),'webhook-signature':`v1,${sig}`}});
}
const hook=(phone,otp='482913')=>({user:{id:'00000000-0000-4000-8000-000000000001',phone},sms:{otp}});
function provider(responses){
 const calls=[];
 const fetchImpl=async(url,options)=>{calls.push({url,body:JSON.parse(options.body),headers:options.headers});const r=responses.shift()??{status:200,body:{messages:[{id:'wamid.teste'}]}};return new Response(JSON.stringify(r.body),{status:r.status});};
 return {calls,fetchImpl};
}

test('mensagem do código: modelo de autenticação com o código no texto e no botão Copiar código',()=>{
 const m=buildCodeMessage('482913');
 assert.equal(m.template,CODE_TEMPLATE);assert.deepEqual(m.params,['482913']);
 assert.deepEqual(m.buttons,[{type:'button',sub_type:'url',index:'0',parameters:[{type:'text',text:'482913'}]}]);
 assert.throws(()=>buildCodeMessage('12ab'));assert.throws(()=>buildCodeMessage(''));
});

test('gancho assinado: envia pelo WhatsApp da clínica e responde 200 vazio',async()=>{
 const p=provider([]);const logs=[];
 const handle=createSendCodeHandler({secret:SECRET,whatsappKey:'chave-ficticia',fetchImpl:p.fetchImpl,now:()=>NOW,log:l=>logs.push(l)});
 for(const phone of ['5519983851726','+5519983851726']){
  const r=await handle(signed(hook(phone)));
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{});assert.equal(r.headers.get('content-type'),'application/json');
 }
 assert.equal(p.calls.length,2);
 const sent=p.calls[0].body;
 assert.equal(sent.to,'5519983851726');assert.equal(sent.template.name,'clinica_codigo_verificacao');assert.equal(sent.template.language.code,'pt_BR');
 assert.deepEqual(sent.template.components,[{type:'body',parameters:[{type:'text',text:'482913'}]},{type:'button',sub_type:'url',index:'0',parameters:[{type:'text',text:'482913'}]}]);
 assert.equal(p.calls[0].headers['D360-API-KEY'],'chave-ficticia');
 assert.deepEqual(logs,[],'sucesso não registra nada');
});

test('sem assinatura válida, com número de fora ou sem configuração, nada é enviado',async()=>{
 const p=provider([]);
 const handle=createSendCodeHandler({secret:SECRET,whatsappKey:'chave-ficticia',fetchImpl:p.fetchImpl,now:()=>NOW});
 const other=randomBytes(32).toString('base64');
 assert.equal((await handle(signed(hook('5519983851726'),{secret:other}))).status,401,'outra chave');
 assert.equal((await handle(signed(hook('5519983851726'),{ts:Math.floor(NOW/1000)-600}))).status,401,'assinatura velha');
 const tampered=signed(hook('5519983851726'));const body=(await tampered.text()).replace('5519983851726','5519900000000');
 assert.equal((await handle(new Request(tampered.url,{method:'POST',body,headers:tampered.headers}))).status,401,'corpo alterado');
 for(const phone of ['14155550100','551933334444','']){
  const r=await handle(signed(hook(phone)));assert.equal(r.status,400);assert.match((await r.json()).error.message,/celular do Brasil/);
 }
 assert.equal((await handle(signed(hook('5519983851726','abc')))).status,400);
 assert.equal((await handle(new Request('https://exemplo.test/send-code',{method:'GET'}))).status,405);
 const off=createSendCodeHandler({secret:'',whatsappKey:'chave-ficticia',fetchImpl:p.fetchImpl,now:()=>NOW});
 assert.equal((await off(signed(hook('5519983851726')))).status,500);
 assert.equal(p.calls.length,0);
});

test('360dialog pedindo calma: 429 com retry-after para o Auth tentar de novo; outra falha vira 500 sem dados pessoais',async()=>{
 const p=provider([{status:429,body:{meta:{developer_message:'Too many requests. Please retry in 2 seconds'}}},{status:400,body:{error:{code:132001,message:'Template does not exist for 5519983851726'}}}]);
 const logs=[];
 const handle=createSendCodeHandler({secret:SECRET,whatsappKey:'chave-ficticia',fetchImpl:p.fetchImpl,now:()=>NOW,log:l=>logs.push(l)});
 const busy=await handle(signed(hook('5519983851726')));
 assert.equal(busy.status,429);assert.equal(busy.headers.get('retry-after'),'2');assert.equal((await busy.json()).error.http_code,429);
 const failed=await handle(signed(hook('5519983851726')));
 assert.equal(failed.status,500);assert.match((await failed.json()).error.message,/Não foi possível enviar o código/);
 assert.equal(logs.length,2);
 for(const l of logs){assert.doesNotMatch(l,/5519983851726|482913/);}
 assert.match(logs[1],/http_400_132001/);
});

test('a rota /send-code da função chega ao gancho sem passar pelo segredo do cron',async()=>{
 let called=0;
 const handle=createAvailabilityEmailHandler({db:{},cronSecret:'segredo-do-cron',sendCodeHandler:async()=>{called++;return new Response('{}',{status:200});}});
 const r=await handle(new Request('https://exemplo.test/functions/v1/availability-email/send-code',{method:'POST',body:'{}'}));
 assert.equal(r.status,200);assert.equal(called,1);
});
