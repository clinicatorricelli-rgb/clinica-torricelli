import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {buildSecurityEmail,processSecurityEmails} from '../supabase/functions/_shared/security-email.mjs';
// Refazer o autenticador do painel: pedido com e-mail e senha, confirmação por link, espera de 24 h
// ou aprovação de outro administrador. Dados fictícios; nada sai para a rede.
const migrations=readdirSync(new URL('../supabase/migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort();

async function fixture(){
 const pg=new PGlite({extensions:{btree_gist}});
 await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;
 grant usage on schema public to anon,authenticated,service_role;
 create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,phone text,phone_confirmed_at timestamptz,raw_user_meta_data jsonb,is_anonymous boolean not null default false);
 create table auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid not null,factor_type text not null default 'totp',status text not null);
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 grant usage on schema auth to anon,authenticated,service_role;grant execute on all functions in schema auth to anon,authenticated,service_role;
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;
 create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
 grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
 for(const name of migrations)await pg.exec(readFileSync(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
 const [edu,sup,ana]=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 for(const [id,email] of [[edu,'eduarda-ficticia@example.test'],[sup,'suporte-ficticio@example.test'],[ana,'ana-ficticia@example.test']])
  await pg.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,email]);
 await pg.query('insert into private.admin_members(user_id) values($1),($2)',[edu,sup]);
 await pg.query("insert into auth.mfa_factors(user_id,status) values($1,'verified'),($2,'verified')",[edu,sup]);
 await pg.query("update public.profiles set display_name='Eduarda Fictícia' where id=$1",[edu]);
 async function as(id,fn,aal='aal1',role='authenticated'){
  await pg.exec(`set role ${role}`);await pg.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(id?{sub:id,role,aal}:{role})]);
  try{return await fn();}finally{await pg.exec('reset role');await pg.query("select set_config('request.jwt.claims','',false)");}
 }
 const rpc=async(sql,params=[])=>(await pg.query(`select ${sql} as r`,params)).rows[0].r;
 const q=async(sql,p=[])=>(await pg.query(sql,p)).rows;
 return {pg,edu,sup,ana,as,rpc,q};
}

test('refazer autenticador: e-mail confirma, espera 24 h ou outro administrador aprova; aí apaga o antigo',async()=>{
 const f=await fixture();try{
  // Só administrador pede; cliente não.
  await assert.rejects(f.as(f.ana,()=>f.rpc('public.request_mfa_reset()')),/Admin required/);
  assert.deepEqual(await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()')),{ok:true,status:'awaiting_email'});
  assert.equal((await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()'))).repeated,true,'pedido aberto não duplica');
  const [mail]=await f.q("select id,link_token,kind from private.security_emails");
  assert.equal(mail.kind,'mfa_confirm');assert.match(mail.link_token,/^[0-9a-f]{64}$/);
  // Só o SHA-256 fica no pedido.
  const [req]=await f.q('select id,token_hash,status from private.mfa_reset_requests');
  assert.notEqual(req.token_hash,mail.link_token);
  // E-mail de confirmação: link para a própria conta.
  const job=(await f.q('select private.prepare_security_email() as j'))[0].j;
  assert.deepEqual([job.kind,job.to,job.token],['mfa_confirm',['eduarda-ficticia@example.test'],mail.link_token]);
  await f.q("select private.finish_security_email($1,'accepted','re_1',null)",[job.id]);
  assert.equal((await f.q('select link_token from private.security_emails where id=$1',[job.id]))[0].link_token,null,'texto do link apagado depois do envio');
  // Link errado não vale; o certo confirma, mesmo sem login (visitante).
  assert.equal((await f.as(null,()=>f.rpc('public.confirm_mfa_reset($1)',['0'.repeat(64)]),'aal1','anon')).ok,false);
  const ok=await f.as(null,()=>f.rpc('public.confirm_mfa_reset($1)',[mail.link_token]),'aal1','anon');
  assert.equal(ok.ok,true);assert.equal(ok.status,'pending');
  // Antes de 24 h: ainda pendente, autenticador intacto; o outro administrador é avisado.
  const st=await f.as(f.edu,()=>f.rpc('public.mfa_reset_status()'));
  assert.equal(st.status,'pending');
  assert.equal((await f.q("select count(*)::int n from auth.mfa_factors where user_id=$1",[f.edu]))[0].n,1);
  const warn=(await f.q('select private.prepare_security_email() as j'))[0].j;
  assert.deepEqual([warn.kind,warn.to,warn.token],['mfa_requested',['suporte-ficticio@example.test'],null]);
  assert.equal(warn.facts.name,'Eduarda Fictícia');
  // Ninguém aprova o próprio pedido; outro administrador sem o código também não.
  await assert.rejects(f.as(f.edu,()=>f.rpc('public.admin_approve_mfa_reset($1)',[req.id])),/Admin MFA required/);
  await assert.rejects(f.as(f.sup,()=>f.rpc('public.admin_approve_mfa_reset($1)',[req.id])),/Admin MFA required/);
  const list=await f.as(f.sup,()=>f.rpc('public.admin_mfa_reset_requests()'),'aal2');
  assert.deepEqual(list.map(r=>r.id),[req.id]);
  assert.deepEqual(await f.as(f.sup,()=>f.rpc('public.admin_approve_mfa_reset($1)',[req.id]),'aal2'),{ok:true});
  // Aprovado: no próximo acesso dela, o autenticador antigo é apagado e todos recebem aviso.
  assert.deepEqual(await f.as(f.edu,()=>f.rpc('public.mfa_reset_status()')),{status:'done'});
  assert.equal((await f.q("select count(*)::int n from auth.mfa_factors where user_id=$1",[f.edu]))[0].n,0);
  assert.equal((await f.q("select count(*)::int n from auth.mfa_factors where user_id=$1",[f.sup]))[0].n,1,'o do outro não muda');
  await f.q("select private.finish_security_email($1,'accepted','re_2',null)",[warn.id]);
  const done=(await f.q('select private.prepare_security_email() as j'))[0].j;
  assert.equal(done.kind,'mfa_done');assert.deepEqual(done.to.sort(),['eduarda-ficticia@example.test','suporte-ficticio@example.test']);
  assert.equal((await f.q("select count(*)::int n from public.audit_log where action like 'mfa_reset.%'"))[0].n,4);
 }finally{await f.pg.close();}
});

test('refazer autenticador: 24 h liberam sozinhas; cancelamento e limite de pedidos',async()=>{
 const f=await fixture();try{
  await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()'));
  const [mail]=await f.q("select link_token from private.security_emails");
  await f.as(null,()=>f.rpc('public.confirm_mfa_reset($1)',[mail.link_token]),'aal1','anon');
  await f.q("update private.mfa_reset_requests set eligible_at=now()-interval '1 minute'");
  assert.equal((await f.as(f.edu,()=>f.rpc('public.mfa_reset_status()'))).status,'done','depois de 24 h, sem aprovação');
  // Novo pedido, cancelado pelo outro administrador (com o código): nada muda.
  await f.q("insert into auth.mfa_factors(user_id,status) values($1,'verified')",[f.edu]);
  await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()'));
  const [r2]=await f.q("select id from private.mfa_reset_requests where status='awaiting_email'");
  assert.equal((await f.as(f.ana,()=>f.rpc('public.cancel_mfa_reset($1)',[r2.id]))).ok,false,'cliente não cancela pedido alheio');
  assert.equal((await f.as(f.sup,()=>f.rpc('public.cancel_mfa_reset($1)',[r2.id]),'aal2')).ok,true);
  assert.equal((await f.as(f.edu,()=>f.rpc('public.mfa_reset_status()'))).status,'none');
  // Terceiro pedido no dia ainda vale; o quarto não.
  await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()'));
  await f.q("update private.mfa_reset_requests set status='cancelled' where status='awaiting_email'");
  assert.deepEqual(await f.as(f.edu,()=>f.rpc('public.request_mfa_reset()')),{ok:false,reason:'too_many'});
  // Sem autenticador confirmado, não há o que refazer.
  await f.q('delete from auth.mfa_factors where user_id=$1',[f.sup]);
  assert.deepEqual(await f.as(f.sup,()=>f.rpc('public.request_mfa_reset()')),{ok:false,reason:'no_factor'});
  // Visitante não pede nem consulta.
  await assert.rejects(f.as(null,()=>f.rpc('public.request_mfa_reset()'),'aal1','anon'),/permission denied/);
 }finally{await f.pg.close();}
});

test('e-mails de segurança: textos e envio com chave de idempotência',async()=>{
 const id='11111111-1111-4111-8111-111111111111',token='a'.repeat(64);
 const c=buildSecurityEmail({id,kind:'mfa_confirm',to:['x@example.test'],token,facts:{name:'Eduarda',email:'x@example.test'}});
 assert.equal(c.subject,'Confirme: refazer o autenticador do painel');assert.ok(c.text.includes(`?mfa_reset=${token}`));
 assert.throws(()=>buildSecurityEmail({id,kind:'mfa_confirm',to:['x@example.test'],token:'curto',facts:{}}),/invalid_private_job/);
 const r=buildSecurityEmail({id,kind:'mfa_requested',to:['y@example.test'],facts:{name:'Eduarda',email:'x@example.test',eligible_at:'2026-12-01T15:00:00Z'}});
 assert.ok(r.text.includes('12:00'));assert.ok(!r.text.includes('mfa_reset='),'aviso aos outros não leva o link');
 const calls=[],done=[];
 const db={prepareSecurityEmail:async()=>calls.length?null:{id,kind:'mfa_done',to:['y@example.test'],facts:{name:'Eduarda',done_at:'2026-12-01T15:00:00Z'}},finishSecurityEmail:async(...a)=>done.push(a)};
 assert.equal(await processSecurityEmails({db,resendKey:'k',fetchImpl:async(u,o)=>{calls.push(o.headers['Idempotency-Key']);return Response.json({id:'22222222-2222-4222-8222-222222222222'});}}),'accepted');
 assert.deepEqual(calls,[`security-email/${id}`]);assert.equal(done[0][1],'accepted');
});
