-- Cadastro com confirmação pelo WhatsApp (pedido do usuário em 08/12/2026): muitas clientes da
-- Eduarda não usam e-mail. O cadastro passa a pedir nome e WhatsApp, e a cliente escolhe como
-- confirmar: pelo e-mail (link, como antes) ou pelo WhatsApp (código de 6 números enviado pelo
-- número da clínica, modelo de autenticação aprovado pela Meta). Quem confirma pelo WhatsApp
-- entra no site com o número e a senha, e recupera a senha com um código pelo WhatsApp.
-- O código é gerado e conferido pelo Supabase Auth; o envio é feito pela função
-- availability-email (rota /send-code, assinada). Nada do código fica no banco.

-- 1) Trava do cadastro: e-mail OU celular do Brasil (o Auth guarda o número sem o "+").
create or replace function public.before_user_created_test_gate(event jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 email text:=nullif(btrim(coalesce(event->'user'->>'email','')),'');
 phone text:=nullif(regexp_replace(coalesce(event->'user'->>'phone',''),'\D','','g'),'');
begin
 if coalesce((event->'user'->>'is_anonymous')::boolean,false) or (email is null and phone is null) then
  return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Cadastro disponível somente com e-mail ou WhatsApp.'));
 end if;
 -- Só celular brasileiro (55 + DDD + 9 + 8 dígitos): evita robôs gerando mensagens pagas para fora.
 if email is null and phone !~ '^55[1-9][1-9]9[0-9]{8}$' then
  return jsonb_build_object('error',jsonb_build_object('http_code',400,'message','Cadastro pelo WhatsApp disponível só para celular do Brasil.'));
 end if;
 if coalesce(event->'user'->'user_metadata'->>'legal_version','') !~ '^legal-[0-9]{4}-[0-9]{2}-v[0-9]+$' then
  return jsonb_build_object('error',jsonb_build_object('http_code',400,'message','Aceite os Termos de uso e o Aviso de privacidade para criar a conta.'));
 end if;
 return '{}'::jsonb;
end;$$;
revoke all on function public.before_user_created_test_gate(jsonb) from public,anon,authenticated;
grant execute on function public.before_user_created_test_gate(jsonb) to supabase_auth_admin;

-- 2) O cadastro já nasce com nome e WhatsApp (digitados no formulário) e, se a cliente marcou,
-- com a permissão para confirmação e lembretes no WhatsApp. O número confirmado pelo código
-- (auth.users.phone) vale mais que o digitado. A cliente pode corrigir nome e número em Meus dados.
create or replace function private.create_profile() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 u jsonb:=to_jsonb(new);
 meta jsonb:=coalesce(u->'raw_user_meta_data','{}'::jsonb);
 name text;phone text;
begin
 name:=left(btrim(regexp_replace(coalesce(meta->>'display_name',''),'[[:cntrl:]]+',' ','g')),100);
 phone:=case when nullif(u->>'phone','') is not null then '+'||regexp_replace(u->>'phone','\D','','g')
  else nullif(btrim(coalesce(meta->>'phone','')),'') end;
 if phone is not null and phone !~ '^\+55[1-9][1-9][0-9]{8,9}$' then phone:=null;end if;
 insert into public.profiles(id,display_name,phone_e164) values(new.id,coalesce(name,''),phone);
 if phone is not null and meta->>'whatsapp_consent'='true' then
  insert into private.client_whatsapp_consent(customer_id,enabled,notice_version)
   values(new.id,true,'whatsapp-cadastro-v1') on conflict(customer_id) do nothing;
 end if;
 return new;
end;$$;

-- 3) Cliente sem e-mail (cadastro pelo WhatsApp): o e-mail de agendamento dela nem entra na fila
-- (antes ficaria como "falhou" por falta de destinatário). O da clínica continua.
create or replace function private.enqueue_booking_emails() returns trigger
language plpgsql security definer set search_path='' as $$
declare ev text;old_start timestamptz;
begin
 if new.status='blocked' or new.customer_id is null then return new;end if;
 if tg_op='INSERT' then
  if new.status<>'confirmed' then return new;end if;
  ev:='booked';
 elsif old.status='confirmed' and new.status='cancelled' then
  ev:='cancelled';
 elsif new.status='confirmed' and old.status='confirmed' and new.starts_at is distinct from old.starts_at then
  ev:='rescheduled';old_start:=old.starts_at;
 else
  return new;
 end if;
 if exists(select 1 from auth.users u where u.id=new.customer_id and nullif(btrim(coalesce(u.email,'')),'') is not null) then
  insert into private.booking_emails(appointment_id,event,audience,facts)
   values(new.id,ev,'client',private.booking_email_facts(new,old_start));
 end if;
 -- Quando a própria clínica cancela, a Eduarda já sabe: só a cliente é avisada.
 if not (ev='cancelled' and new.cancel_kind='clinic') then
  insert into private.booking_emails(appointment_id,event,audience,facts)
   values(new.id,ev,'clinic',private.booking_email_facts(new,old_start));
 end if;
 return new;
end;$$;
revoke all on function private.enqueue_booking_emails() from public,anon,authenticated;

-- 4) Contas no painel: mostra o WhatsApp e como a cliente entra; busca também pelo número.
create or replace function public.admin_list_accounts(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare term text:=nullif(btrim(coalesce(p_search,'')),'');digits text;total integer;items jsonb;
begin
 if not private.is_admin() then raise exception 'Admin MFA required' using errcode='42501';end if;
 if term is not null and length(term)>100 then raise exception 'Invalid search';end if;
 digits:=regexp_replace(coalesce(term,''),'\D','','g');
 select count(*)::integer into total from public.profiles;
 select coalesce(jsonb_agg(x.item order by x.created_at desc),'[]'::jsonb) into items from (
  select p.created_at,jsonb_build_object(
   'id',p.id,'name',p.display_name,'email',u.email,'phone',p.phone_e164,
   'login',case when nullif(btrim(coalesce(u.email,'')),'') is null then 'whatsapp' else 'email' end,
   'created_at',p.created_at,
   'email_confirmed',coalesce(u.email_confirmed_at,u.phone_confirmed_at) is not null,
   'is_admin',exists(select 1 from private.admin_members m where m.user_id=p.id),
   'has_history',exists(select 1 from public.appointments a where a.customer_id=p.id)
     or exists(select 1 from public.appointment_fees f where f.customer_id=p.id)) as item
  from public.profiles p join auth.users u on u.id=p.id
  where term is null or p.display_name ilike '%'||term||'%' or u.email ilike '%'||term||'%'
   or (length(digits)>=4 and (regexp_replace(coalesce(p.phone_e164,''),'\D','','g') like '%'||digits||'%'
    or regexp_replace(coalesce(u.phone,''),'\D','','g') like '%'||digits||'%'))
  order by p.created_at desc limit 50) x;
 return jsonb_build_object('total',total,'items',items);
end;$$;
revoke all on function public.admin_list_accounts(text) from public,anon;
grant execute on function public.admin_list_accounts(text) to authenticated;
