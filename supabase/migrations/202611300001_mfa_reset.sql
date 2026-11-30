-- Refazer o autenticador do painel (pedido do usuário em 30/11/2026), para troca ou perda de
-- celular, sem precisar de alguém mexer direto no banco:
--   1. Com e-mail e senha (sem o código), o administrador pede para refazer o autenticador.
--   2. Um link vai para o e-mail da própria conta; vale por 1 hora e confirma o pedido.
--   3. O autenticador antigo só é apagado 24 horas depois da confirmação, ou na hora se outro
--      administrador (logado com o código) aprovar. Os outros administradores recebem e-mail
--      e podem cancelar. Ao apagar, todos recebem um aviso.
-- O e-mail sozinho não basta (ele também troca a senha): por isso a espera e o aviso.
-- Do link guarda-se só o SHA-256; o texto do link fica no máximo até o e-mail sair.

create table private.mfa_reset_requests(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
 status text not null default 'awaiting_email' check(status in ('awaiting_email','pending','done','cancelled','expired')),
 created_at timestamptz not null default now(),
 email_confirmed_at timestamptz,
 eligible_at timestamptz,
 approved_by uuid,
 approved_at timestamptz,
 cancelled_by uuid,
 cancelled_at timestamptz,
 done_at timestamptz
);
create unique index mfa_reset_one_open on private.mfa_reset_requests(user_id) where status in ('awaiting_email','pending');
alter table private.mfa_reset_requests enable row level security;
revoke all on private.mfa_reset_requests from public,anon,authenticated;

create table private.security_emails(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references private.mfa_reset_requests(id) on delete cascade,
 kind text not null check(kind in ('mfa_confirm','mfa_requested','mfa_done')),
 link_token text check(link_token is null or link_token ~ '^[0-9a-f]{64}$'),
 status text not null default 'pending' check(status in ('pending','sending','sent','failed','skipped')),
 attempts integer not null default 0 check(attempts between 0 and 6),
 next_attempt_at timestamptz not null default now(),
 provider_id text,
 last_code text,
 created_at timestamptz not null default now(),
 sent_at timestamptz
);
create index security_emails_due on private.security_emails(next_attempt_at) where status in ('pending','sending');
alter table private.security_emails enable row level security;
revoke all on private.security_emails from public,anon,authenticated;

create function private.mfa_token_hash(p_token text) returns text
language sql immutable set search_path='' as $$ select encode(sha256(convert_to(p_token,'utf8')),'hex') $$;

-- Passo 1: pedido (administrador com e-mail e senha; o código não é exigido, é o que se perdeu).
create function public.request_mfa_reset() returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();r private.mfa_reset_requests;token text;
begin
 if uid is null or not exists(select 1 from private.admin_members where user_id=uid) then raise exception 'Admin required' using errcode='42501';end if;
 if not exists(select 1 from auth.mfa_factors where user_id=uid and status='verified') then return jsonb_build_object('ok',false,'reason','no_factor');end if;
 update private.mfa_reset_requests set status='expired'
  where user_id=uid and status='awaiting_email' and created_at<now()-interval '1 hour';
 select * into r from private.mfa_reset_requests where user_id=uid and status in ('awaiting_email','pending');
 if found then
  return jsonb_build_object('ok',true,'status',r.status,'eligible_at',r.eligible_at,'repeated',true);
 end if;
 if (select count(*) from private.mfa_reset_requests where user_id=uid and created_at>now()-interval '24 hours')>=3 then
  return jsonb_build_object('ok',false,'reason','too_many');
 end if;
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into private.mfa_reset_requests(user_id,token_hash) values(uid,private.mfa_token_hash(token)) returning * into r;
 insert into private.security_emails(request_id,kind,link_token) values(r.id,'mfa_confirm',token);
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'mfa_reset.requested',r.id);
 return jsonb_build_object('ok',true,'status','awaiting_email');
end;$$;

-- Passo 2: link do e-mail (pode ser aberto em qualquer navegador, sem login).
create function public.confirm_mfa_reset(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.mfa_reset_requests;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok',false,'reason','invalid');end if;
 select * into r from private.mfa_reset_requests where token_hash=private.mfa_token_hash(p_token) for update;
 if not found then return jsonb_build_object('ok',false,'reason','invalid');end if;
 if r.status='pending' then return jsonb_build_object('ok',true,'status','pending','eligible_at',r.eligible_at,'repeated',true);end if;
 if r.status<>'awaiting_email' or r.created_at<now()-interval '1 hour' then return jsonb_build_object('ok',false,'reason','expired');end if;
 update private.mfa_reset_requests set status='pending',email_confirmed_at=now(),eligible_at=now()+interval '24 hours' where id=r.id returning * into r;
 insert into private.security_emails(request_id,kind) values(r.id,'mfa_requested');
 insert into public.audit_log(actor_id,action,entity_id) values(r.user_id,'mfa_reset.confirmed',r.id);
 return jsonb_build_object('ok',true,'status','pending','eligible_at',r.eligible_at);
end;$$;

-- Situação do pedido de quem está entrando; se já liberado (24 h ou aprovado), apaga o
-- autenticador antigo e devolve 'done' para o site mostrar um QR Code novo.
create function public.mfa_reset_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();r private.mfa_reset_requests;
begin
 if uid is null or not exists(select 1 from private.admin_members where user_id=uid) then return jsonb_build_object('status','none');end if;
 select * into r from private.mfa_reset_requests where user_id=uid and status in ('awaiting_email','pending') for update;
 if not found then return jsonb_build_object('status','none');end if;
 if r.status='awaiting_email' then
  if r.created_at<now()-interval '1 hour' then
   update private.mfa_reset_requests set status='expired' where id=r.id;
   return jsonb_build_object('status','none');
  end if;
  return jsonb_build_object('status','awaiting_email');
 end if;
 if r.eligible_at>now() then
  return jsonb_build_object('status','pending','eligible_at',r.eligible_at,'request_id',r.id);
 end if;
 delete from auth.mfa_factors where user_id=uid;
 update private.mfa_reset_requests set status='done',done_at=now() where id=r.id;
 insert into private.security_emails(request_id,kind) values(r.id,'mfa_done');
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'mfa_reset.done',r.id);
 return jsonb_build_object('status','done');
end;$$;

-- Cancelar: a própria pessoa, ou outro administrador logado com o código.
create function public.cancel_mfa_reset(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();r private.mfa_reset_requests;
begin
 if uid is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into r from private.mfa_reset_requests where id=p_id for update;
 if not found or (r.user_id<>uid and not private.is_admin()) then return jsonb_build_object('ok',false,'reason','not_found');end if;
 if r.status not in ('awaiting_email','pending') then return jsonb_build_object('ok',false,'reason','closed','status',r.status);end if;
 update private.mfa_reset_requests set status='cancelled',cancelled_by=uid,cancelled_at=now() where id=r.id;
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'mfa_reset.cancelled',r.id);
 return jsonb_build_object('ok',true);
end;$$;

-- Aprovar na hora: só outro administrador, logado com o código.
create function public.admin_approve_mfa_reset(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();r private.mfa_reset_requests;
begin
 if not private.is_admin() then raise exception 'Admin MFA required' using errcode='42501';end if;
 select * into r from private.mfa_reset_requests where id=p_id for update;
 if not found then return jsonb_build_object('ok',false,'reason','not_found');end if;
 if r.user_id=uid then return jsonb_build_object('ok',false,'reason','own_request');end if;
 if r.status<>'pending' then return jsonb_build_object('ok',false,'reason','not_pending','status',r.status);end if;
 update private.mfa_reset_requests set approved_by=uid,approved_at=now(),eligible_at=least(eligible_at,now()) where id=r.id;
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'mfa_reset.approved',r.id);
 return jsonb_build_object('ok',true);
end;$$;

-- Pedidos dos outros administradores, para aprovar ou cancelar no painel.
create function public.admin_mfa_reset_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Admin MFA required' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,'name',coalesce(nullif(p.display_name,''),u.email),'email',u.email,
   'created_at',r.created_at,'eligible_at',r.eligible_at) order by r.created_at)
  from private.mfa_reset_requests r join auth.users u on u.id=r.user_id left join public.profiles p on p.id=r.user_id
  where r.status='pending' and r.user_id<>auth.uid()),'[]'::jsonb);
end;$$;

-- Fila dos e-mails de segurança, consumida pelo mesmo cron dos outros e-mails.
create function private.prepare_security_email() returns jsonb
language plpgsql security definer set search_path='' as $$
declare e private.security_emails;r private.mfa_reset_requests;recipients text[];who text;who_email text;
begin
 update private.security_emails set status='skipped',last_code='stale',link_token=null
  where status in ('pending','sending') and created_at<now()-case when kind='mfa_confirm' then interval '1 hour' else interval '24 hours' end;
 select * into e from private.security_emails where status in ('pending','sending') and next_attempt_at<=now()
  order by created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 if e.attempts>=5 then
  update private.security_emails set status='failed',last_code=coalesce(last_code,'too_many_attempts'),link_token=null where id=e.id;
  return jsonb_build_object('id',e.id,'skip',true);
 end if;
 select * into r from private.mfa_reset_requests where id=e.request_id;
 select coalesce(nullif(p.display_name,''),u.email),u.email into who,who_email from auth.users u left join public.profiles p on p.id=u.id where u.id=r.user_id;
 if e.kind='mfa_confirm' then
  if r.status<>'awaiting_email' then
   update private.security_emails set status='skipped',last_code='request_closed',link_token=null where id=e.id;
   return jsonb_build_object('id',e.id,'skip',true);
  end if;
  select array_agg(u.email) into recipients from auth.users u where u.id=r.user_id and u.email is not null and u.email_confirmed_at is not null;
 else
  select array_agg(distinct u.email order by u.email) into recipients from private.admin_members m join auth.users u on u.id=m.user_id
   where u.email is not null and u.email_confirmed_at is not null and (e.kind='mfa_done' or u.id<>r.user_id);
 end if;
 if recipients is null or cardinality(recipients)=0 then
  update private.security_emails set status='skipped',last_code='no_recipient',link_token=null where id=e.id;
  return jsonb_build_object('id',e.id,'skip',true);
 end if;
 update private.security_emails set status='sending',attempts=attempts+1,next_attempt_at=now()+interval '2 minutes' where id=e.id;
 return jsonb_build_object('id',e.id,'kind',e.kind,'to',to_jsonb(recipients),'token',e.link_token,
  'facts',jsonb_build_object('name',who,'email',who_email,'eligible_at',r.eligible_at,'done_at',r.done_at));
end;$$;

create function private.finish_security_email(p_id uuid,p_outcome text,p_provider_id text,p_code text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_outcome='accepted' then
  update private.security_emails set status='sent',provider_id=p_provider_id,last_code=null,sent_at=now(),link_token=null where id=p_id and status='sending';
 elsif p_outcome='retry' then
  update private.security_emails set status=case when attempts>=5 then 'failed' else 'pending' end,last_code=p_code,
   link_token=case when attempts>=5 then null else link_token end,
   next_attempt_at=now()+(power(2,attempts)::int*interval '1 minute') where id=p_id and status='sending';
 else
  update private.security_emails set status='failed',last_code=p_code,link_token=null where id=p_id and status='sending';
 end if;
end;$$;

revoke all on function private.mfa_token_hash(text),private.prepare_security_email(),private.finish_security_email(uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.request_mfa_reset(),public.confirm_mfa_reset(text),public.mfa_reset_status(),public.cancel_mfa_reset(uuid),
 public.admin_approve_mfa_reset(uuid),public.admin_mfa_reset_requests() from public,anon;
grant execute on function public.request_mfa_reset(),public.mfa_reset_status(),public.cancel_mfa_reset(uuid),
 public.admin_approve_mfa_reset(uuid),public.admin_mfa_reset_requests() to authenticated;
grant execute on function public.confirm_mfa_reset(text) to anon,authenticated;
