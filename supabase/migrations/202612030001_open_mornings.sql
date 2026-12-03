-- Fim do estágio da Eduarda (pedido do usuário em 03/12/2026): as manhãs deixam de ser fechadas
-- e o atendimento passa a começar às 6h, de segunda a sábado (fechamento igual: 22h de segunda a
-- sexta, 18h no sábado; domingo continua fechado). A restrição "Estágio: manhã fechada" termina
-- ontem (fica no histórico) e a validação dos agendamentos pelo site passa a seguir a tabela de
-- horários da semana, em vez de um horário fixo no código.

update public.availability_restrictions
 set until_date=greatest(from_date,(now() at time zone 'America/Sao_Paulo')::date-1)
 where until_date is null or until_date>=(now() at time zone 'America/Sao_Paulo')::date;

update public.weekly_availability set opens_at='06:00' where weekday between 1 and 6;

create or replace function private.validate_appointment() returns trigger language plpgsql set search_path='' as $$
declare local_start timestamp; local_end timestamp; w public.weekly_availability;
begin
 if new.status='blocked' or new.source='manual' then return new; end if;
 local_start:=new.starts_at at time zone 'America/Sao_Paulo'; local_end:=new.ends_at at time zone 'America/Sao_Paulo';
 select * into w from public.weekly_availability where weekday=extract(isodow from local_start)::integer;
 if not found or local_start::date<>local_end::date or local_start::time<w.opens_at or local_end::time>w.closes_at then
  raise exception 'Outside clinic operating limits';
 end if;
 return new;
end; $$;
