-- Primeiro horário às 7h (pedido do usuário em 03/12/2026, no mesmo dia em que as manhãs abriram
-- às 6h): de segunda a sábado o atendimento pelo site começa às 7h. O fechamento continua 22h de
-- segunda a sexta e 18h no sábado; domingo fechado. A validação dos agendamentos já segue esta
-- tabela. A agenda paralela da Eduarda não tem trava de horário e não muda.
update public.weekly_availability set opens_at='07:00' where weekday between 1 and 6;
