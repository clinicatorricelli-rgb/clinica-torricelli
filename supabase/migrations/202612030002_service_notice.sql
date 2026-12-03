-- Antecedência mínima por serviço (pedido do usuário em 03/12/2026): a Eduarda escolhe no painel,
-- serviço a serviço, com quanto tempo de antecedência a cliente pode marcar (ex.: 1 h para alguns
-- procedimentos). Sem escolha, vale a antecedência geral de clinic_settings.min_notice_minutes.
-- Vale para os horários mostrados, para o agendamento e para a remarcação.

alter table public.services add column min_notice_minutes integer check(min_notice_minutes is null or min_notice_minutes between 0 and 2880);

drop function private.day_slots(date,integer,uuid);
create function private.day_slots(p_day date,p_minutes integer,p_ignore uuid default null,p_service_id integer default null)
returns setof timestamptz language plpgsql stable security definer set search_path='' as $$
declare w public.weekly_availability;cfg public.clinic_settings;t timestamp;stamp timestamptz;today date;notice integer;
begin
 select * into cfg from public.clinic_settings where id;
 today:=(now() at time zone 'America/Sao_Paulo')::date;
 if p_day is null or p_minutes is null or p_minutes<=0 or p_day<today or p_day>today+cfg.availability_horizon_days then return;end if;
 select * into w from public.weekly_availability where weekday=extract(isodow from p_day)::integer;if not found then return;end if;
 notice:=coalesce((select s.min_notice_minutes from public.services s where s.id=p_service_id),cfg.min_notice_minutes);
 for t in select generate_series(p_day+w.opens_at,p_day+w.closes_at-p_minutes*interval '1 minute',interval '30 minutes') loop
  stamp:=t at time zone 'America/Sao_Paulo';
  if stamp>now()+notice*interval '1 minute' and private.slot_allowed(p_day,t::time,p_minutes,cfg.buffer_minutes,p_ignore) then return next stamp;end if;
 end loop;
end;$$;
revoke all on function private.day_slots(date,integer,uuid,integer) from public,anon,authenticated;

create or replace function public.available_slots(p_service_id integer,p_day date)
returns table(starts_at timestamptz,ends_at timestamptz,price_cents integer,fee_cents integer)
language plpgsql stable security definer set search_path='' as $$
declare svc public.services;pct integer;stamp timestamptz;
begin
 select * into svc from public.services where id=p_service_id and active;if not found then return;end if;
 select r.fee_percent into pct from public.clinic_settings c join public.booking_rules r on r.version=c.booking_rule_version where c.id;
 for stamp in select slot from private.day_slots(p_day,svc.duration_minutes,null,svc.id) slot loop
  starts_at:=stamp;ends_at:=stamp+svc.duration_minutes*interval '1 minute';price_cents:=svc.price_cents;fee_cents:=(svc.price_cents*pct+50)/100;return next;
 end loop;
end;$$;
create or replace function public.book_appointment(p_service_id integer,p_start timestamptz,p_rule_version text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();cfg public.clinic_settings;svc public.services;rule public.booking_rules;prof public.profiles;
 a public.appointments;day date;intake integer;
begin
 if uid is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_service_id is null or p_start is null or p_rule_version is null or p_request_id is null then raise exception 'Invalid booking request';end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,43));
 select * into a from public.appointments where customer_id=uid and request_id=p_request_id;
 if found then return jsonb_build_object('ok',true,'repeated',true,'appointment',private.appointment_json(a));end if;
 select * into cfg from public.clinic_settings where id;
 if not cfg.booking_enabled then return jsonb_build_object('ok',false,'reason','booking_disabled');end if;
 if p_rule_version is distinct from cfg.booking_rule_version then return jsonb_build_object('ok',false,'reason','rule_changed');end if;
 select * into rule from public.booking_rules where version=cfg.booking_rule_version;
 select * into svc from public.services where id=p_service_id and active;
 if not found then return jsonb_build_object('ok',false,'reason','service_unavailable');end if;
 select * into prof from public.profiles where id=uid;
 if not found or btrim(prof.display_name)='' or prof.phone_e164 is null then return jsonb_build_object('ok',false,'reason','profile_incomplete');end if;
 if exists(select 1 from public.appointment_fees f where f.customer_id=uid and f.status='confirmed') then return jsonb_build_object('ok',false,'reason','outstanding_fee');end if;
 if (select count(*) from public.appointments x where x.customer_id=uid and x.status='confirmed' and x.starts_at>now())>=cfg.max_future_bookings then
  return jsonb_build_object('ok',false,'reason','limit_reached','limit',cfg.max_future_bookings);end if;
 if svc.requires_intake then
  select i.revision into intake from public.client_intake_current i where i.customer_id=uid;
  if not found then return jsonb_build_object('ok',false,'reason','intake_required');end if;
 end if;
 day:=(p_start at time zone 'America/Sao_Paulo')::date;
 perform pg_advisory_xact_lock(hashtextextended(day::text,41));
 if not exists(select 1 from private.day_slots(day,svc.duration_minutes,null,svc.id) slot where slot=p_start) then return jsonb_build_object('ok',false,'reason','slot_unavailable');end if;
 begin
  insert into public.appointments(customer_id,service_id,starts_at,ends_at,busy_until,status,price_cents,fee_cents,buffer_minutes,rule_version,rule_accepted_at,intake_revision,request_id)
  values(uid,svc.id,p_start,p_start+svc.duration_minutes*interval '1 minute',p_start+(svc.duration_minutes+cfg.buffer_minutes)*interval '1 minute','confirmed',
   svc.price_cents,(svc.price_cents*rule.fee_percent+50)/100,cfg.buffer_minutes,rule.version,now(),intake,p_request_id) returning * into a;
 exception when exclusion_violation then return jsonb_build_object('ok',false,'reason','slot_unavailable');
 end;
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'appointment.booked',a.id);
 return jsonb_build_object('ok',true,'appointment',private.appointment_json(a));
end;$$;
create or replace function public.reschedule_appointment(p_id uuid,p_start timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();a public.appointments;rule public.booking_rules;cfg public.clinic_settings;minutes integer;day date;
begin
 if uid is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_id is null or p_start is null then raise exception 'Invalid reschedule request';end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,43));
 select * into a from public.appointments where id=p_id and customer_id=uid for update;
 if not found then return jsonb_build_object('ok',false,'reason','not_found');end if;
 if a.status<>'confirmed' or a.starts_at<=now() then return jsonb_build_object('ok',false,'reason','not_reschedulable');end if;
 if a.starts_at=p_start then return jsonb_build_object('ok',true,'repeated',true,'appointment',private.appointment_json(a));end if;
 select * into cfg from public.clinic_settings where id;
 if not cfg.booking_enabled then return jsonb_build_object('ok',false,'reason','booking_disabled');end if;
 select * into rule from public.booking_rules where version=coalesce(a.rule_version,cfg.booking_rule_version);
 if now()>private.free_change_until(a,rule) then return jsonb_build_object('ok',false,'reason','too_late');end if;
 minutes:=(extract(epoch from a.ends_at-a.starts_at)/60)::integer;
 day:=(p_start at time zone 'America/Sao_Paulo')::date;
 perform pg_advisory_xact_lock(hashtextextended(day::text,41));
 if not exists(select 1 from private.day_slots(day,minutes,a.id,a.service_id) slot where slot=p_start) then return jsonb_build_object('ok',false,'reason','slot_unavailable');end if;
 begin
  update public.appointments set starts_at=p_start,ends_at=p_start+minutes*interval '1 minute',busy_until=p_start+(minutes+cfg.buffer_minutes)*interval '1 minute',
   buffer_minutes=cfg.buffer_minutes,booked_at=now(),reschedule_count=reschedule_count+1 where id=a.id returning * into a;
 exception when exclusion_violation then return jsonb_build_object('ok',false,'reason','slot_unavailable');
 end;
 insert into public.audit_log(actor_id,action,entity_id) values(uid,'appointment.rescheduled',a.id);
 return jsonb_build_object('ok',true,'appointment',private.appointment_json(a));
end;$$;
create or replace function public.reschedule_slots(p_id uuid,p_day date)
returns table(starts_at timestamptz,ends_at timestamptz) language plpgsql stable security definer set search_path='' as $$
declare a public.appointments;minutes integer;stamp timestamptz;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select * into a from public.appointments x where x.id=p_id and x.customer_id=auth.uid() and x.status='confirmed' and x.starts_at>now();
 if not found then return;end if;
 minutes:=(extract(epoch from a.ends_at-a.starts_at)/60)::integer;
 for stamp in select slot from private.day_slots(p_day,minutes,a.id,a.service_id) slot loop
  if stamp<>a.starts_at then starts_at:=stamp;ends_at:=stamp+minutes*interval '1 minute';return next;end if;
 end loop;
end;$$;

create or replace function public.booking_info() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('enabled',c.booking_enabled,'max_future_bookings',c.max_future_bookings,'min_notice_minutes',c.min_notice_minutes,
  'service_notice',(select coalesce(jsonb_object_agg(s.id::text,s.min_notice_minutes),'{}'::jsonb) from public.services s where s.min_notice_minutes is not null),
  'rule',case when r.version is null then null else jsonb_build_object('version',r.version,'body',r.body,
   'late_notice_hours',r.late_notice_hours,'fee_percent',r.fee_percent,'grace_minutes',r.grace_minutes) end)
 from public.clinic_settings c left join public.booking_rules r on r.version=c.booking_rule_version where c.id;
$$;

-- Painel: antecedência de um serviço (nulo = usar a geral).
create function public.admin_set_service_notice(p_service_id integer,p_minutes integer) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Admin MFA required' using errcode='42501';end if;
 if p_minutes is not null and p_minutes not between 0 and 2880 then return jsonb_build_object('ok',false,'reason','invalid_notice');end if;
 update public.services set min_notice_minutes=p_minutes where id=p_service_id;
 if not found then return jsonb_build_object('ok',false,'reason','service_not_found');end if;
 insert into public.audit_log(actor_id,action,entity_id) values(auth.uid(),'booking.service_notice_changed',null);
 return jsonb_build_object('ok',true,'service_id',p_service_id,'min_notice_minutes',p_minutes);
end;$$;
revoke all on function public.admin_set_service_notice(integer,integer) from public,anon;
grant execute on function public.admin_set_service_notice(integer,integer) to authenticated;
