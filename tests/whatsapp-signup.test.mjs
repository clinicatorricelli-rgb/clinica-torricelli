import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';import {btree_gist} from '@electric-sql/pglite/contrib/btree_gist';
import {LEGAL_VERSION} from '../src/legal.mjs';
// Cadastro pelo WhatsApp (08/12/2026): trava do cadastro, cadastro já com nome, WhatsApp e
// permissão, e-mail de agendamento só para quem tem e-mail e busca por número no painel.
// Pessoas e números fictícios; nada sai para a rede.
const migrations=readdirSync(new URL('../supabase/migrations/',import.meta.url)).filter(n=>n.endsWith('.sql')).sort();
const RULE='falta-2026-11-v1';

async function fixture(){
 const pg=new PGlite({extensions:{btree_gist}});
 await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;
 create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,phone text,phone_confirmed_at timestamptz,raw_user_meta_data jsonb,is_anonymous boolean not null default false);
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 grant usage on schema auth to anon,authenticated,service_role;grant execute on all functions in schema auth to anon,authenticated,service_role;
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);alter table storage.objects enable row level security;
 create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
 grant usage on schema storage to authenticated;grant select,insert,update,delete on storage.objects to authenticated;`);
 for(const name of migrations)await pg.exec(readFileSync(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
 const [ana,admin]=[crypto.randomUUID(),crypto.randomUUID()];
 await pg.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[ana,'ana-ficticia@example.test']);
 await pg.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[admin,'clinica-ficticia@example.test']);
 await pg.query('insert into private.admin_members(user_id) values($1)',[admin]);
 await pg.query("update public.profiles set display_name='Ana Fictícia',phone_e164='+5511900000001' where id=$1",[ana]);
 async function as(id,fn,aal='aal1'){
  await pg.exec('set role authenticated');await pg.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,role:'authenticated',aal})]);
  try{return await fn();}finally{await pg.exec('reset role');await pg.query("select set_config('request.jwt.claims','',false)");}
 }
 const rpc=async(sql,params=[])=>(await pg.query(`select ${sql} as r`,params)).rows[0].r;
 await as(admin,()=>rpc('public.admin_set_booking_enabled(true)'),'aal2');
 const monday=(await pg.query("select to_char(date_trunc('week',now() at time zone 'America/Sao_Paulo')::date+14,'YYYY-MM-DD') as d")).rows[0].d;
 const at=time=>`${monday}T${time}:00-03:00`;
 const service=1; // serviço sem ficha obrigatória
 const book=start=>as(ana,()=>rpc('public.book_appointment($1,$2,$3,$4)',[service,start,RULE,crypto.randomUUID()]));
 const outbox=async()=>(await pg.query('select * from private.booking_emails order by created_at,audience')).rows;
 const db={
  prepareBookingEmail:async()=>(await pg.query('select private.prepare_booking_email() as job')).rows[0].job,
  finishBookingEmail:async(id,outcome,providerId,code)=>{await pg.query('select private.finish_booking_email($1,$2,$3,$4)',[id,outcome,providerId,code]);},
 };
 return{pg,ana,admin,as,rpc,at,book,outbox,db};
}

test('trava do cadastro: e-mail ou celular do Brasil, sempre com aceite dos textos legais',async()=>{
 const f=await fixture();try{
  await f.pg.exec('set role supabase_auth_admin');
  const check=async user=>(await f.pg.query('select public.before_user_created_test_gate($1) as o',[{user}])).rows[0].o;
  const legal={legal_version:LEGAL_VERSION};
  assert.deepEqual(await check({phone:'5519983851726',user_metadata:legal}),{});
  assert.deepEqual(await check({phone:'+5519983851726',user_metadata:legal}),{});
  assert.deepEqual(await check({email:'nova@example.test',user_metadata:legal}),{});
  assert.equal((await check({phone:'14155550100',user_metadata:legal})).error.http_code,400,'número de fora');
  assert.equal((await check({phone:'551933334444',user_metadata:legal})).error.http_code,400,'telefone fixo');
  assert.equal((await check({phone:'5519983851726'})).error.http_code,400,'sem aceite');
  assert.equal((await check({phone:'',email:'',user_metadata:legal})).error.http_code,403);
  assert.equal((await check({phone:'5519983851726',is_anonymous:true,user_metadata:legal})).error.http_code,403);
  await f.pg.exec('reset role');
 }finally{await f.pg.close();}
});

test('cadastro já nasce com nome, WhatsApp e permissão; o número confirmado vale mais que o digitado',async()=>{
 const f=await fixture();try{
  const bia=crypto.randomUUID(),caio=crypto.randomUUID(),duda=crypto.randomUUID();
  await f.pg.query('insert into auth.users(id,phone,raw_user_meta_data) values($1,$2,$3)',[bia,'5519988887777',{display_name:' Bia\nFictícia ',phone:'+5511911112222',whatsapp_consent:true,legal_version:LEGAL_VERSION}]);
  await f.pg.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[caio,'caio-ficticio@example.test',{display_name:'Caio',phone:'+5519977776666',whatsapp_consent:false}]);
  await f.pg.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[duda,'duda-ficticia@example.test',{phone:'abc',whatsapp_consent:true}]);
  const prof=async id=>(await f.pg.query('select display_name,phone_e164 from public.profiles where id=$1',[id])).rows[0];
  const consent=async id=>(await f.pg.query('select enabled,notice_version from private.client_whatsapp_consent where customer_id=$1',[id])).rows[0];
  assert.deepEqual(await prof(bia),{display_name:'Bia Fictícia',phone_e164:'+5519988887777'});
  assert.deepEqual(await consent(bia),{enabled:true,notice_version:'whatsapp-cadastro-v1'});
  assert.deepEqual(await prof(caio),{display_name:'Caio',phone_e164:'+5519977776666'});
  assert.equal(await consent(caio),undefined,'sem a caixa marcada, sem permissão');
  assert.deepEqual(await prof(duda),{display_name:'',phone_e164:null},'número inválido não entra');
  assert.equal(await consent(duda),undefined);
 }finally{await f.pg.close();}
});

test('cliente só com WhatsApp: agenda sem e-mail para ela, com aviso à clínica e mensagens no WhatsApp',async()=>{
 const f=await fixture();try{
  const bia=crypto.randomUUID();
  await f.pg.query('insert into auth.users(id,phone,phone_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)',[bia,'5519988887777',{display_name:'Bia Fictícia',whatsapp_consent:true}]);
  const r=await f.as(bia,()=>f.rpc('public.book_appointment($1,$2,$3,$4)',[1,f.at('14:00'),RULE,crypto.randomUUID()]));
  assert.equal(r.ok,true,JSON.stringify(r));
  assert.deepEqual((await f.outbox()).map(x=>[x.event,x.audience]),[['booked','clinic']]);
  const wa=(await f.pg.query('select kind from private.client_whatsapp_messages where appointment_id=$1',[r.appointment.id])).rows.map(x=>x.kind);
  assert.ok(wa.includes('confirmation'),JSON.stringify(wa));
  // A cliente com e-mail continua recebendo o dela.
  const b=await f.book(f.at('16:00'));assert.equal(b.ok,true,JSON.stringify(b));
  assert.deepEqual((await f.outbox()).filter(x=>x.appointment_id===b.appointment.id).map(x=>x.audience),['client','clinic']);
 }finally{await f.pg.close();}
});

test('painel: conta pelo WhatsApp aparece com o número e é achada pelos dígitos',async()=>{
 const f=await fixture();try{
  const bia=crypto.randomUUID(),eva=crypto.randomUUID();
  await f.pg.query('insert into auth.users(id,phone,phone_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)',[bia,'5519988887777',{display_name:'Bia Fictícia'}]);
  await f.pg.query('insert into auth.users(id,phone,raw_user_meta_data) values($1,$2,$3)',[eva,'5519966665555',{display_name:'Eva Fictícia'}]);
  const list=search=>f.as(f.admin,()=>f.rpc('public.admin_list_accounts($1)',[search]),'aal2');
  let r=await list('(19) 98888-7777');
  assert.deepEqual(r.items.map(i=>[i.name,i.phone,i.login,i.email_confirmed]),[['Bia Fictícia','+5519988887777','whatsapp',true]]);
  r=await list('66655');assert.deepEqual(r.items.map(i=>[i.name,i.email_confirmed]),[['Eva Fictícia',false]]);
  r=await list('ana-ficticia');assert.deepEqual(r.items.map(i=>[i.login,i.phone]),[['email','+5511900000001']]);
  assert.equal((await list('123')).items.length,0,'poucos dígitos não buscam por número');
  await assert.rejects(f.as(f.ana,()=>f.rpc('public.admin_list_accounts($1)',[null])),/Admin MFA required/);
 }finally{await f.pg.close();}
});
