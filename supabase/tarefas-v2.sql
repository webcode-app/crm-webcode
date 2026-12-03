-- Tarefas v2: uma lista só. O "próximo passo" de cada lead vira uma tarefa ligada ao lead,
-- com status (a fazer, fazendo, feito), responsável e prazo.
-- Rode no SQL Editor do Supabase do CRM (projeto chhbavxlemczpaqmlzin), depois de gestao.sql.
-- Seguro e repetível: só acrescenta colunas, um índice e um gatilho. Não apaga nem altera nada dos leads.
-- Rodar de novo não duplica tarefas (cada próximo passo tem uma chave única em "origem").

alter table public.tarefas add column if not exists status text not null default 'a_fazer';
alter table public.tarefas add column if not exists origem text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tarefas_status_ck') then
    alter table public.tarefas add constraint tarefas_status_ck check (status in ('a_fazer', 'fazendo', 'feito'));
  end if;
end $$;
create unique index if not exists tarefas_origem_uk on public.tarefas (origem);
create index if not exists tarefas_lead on public.tarefas (lead_id) where feito_em is null;

-- Tarefas já concluídas ficam com status "feito".
update public.tarefas set status = 'feito' where feito_em is not null and status <> 'feito';

-- Quem da equipe tem esse nome (o lead guarda o nome, a tarefa guarda o usuário).
create or replace function public._equipe_por_nome(p_nome text)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.user_id from public.equipe e
  where lower(trim(e.nome)) = lower(trim(p_nome)) limit 1;
$$;
revoke all on function public._equipe_por_nome(text) from public, anon, authenticated;

-- Cria ou atualiza a tarefa "próximo passo" de um lead. Chave: origem = 'passo:<id do lead>'.
create or replace function public._passo_para_tarefa(p_id text, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_titulo text := nullif(trim(coalesce(p_data->>'nextStep', '')), '');
  v_data date;
  v_resp uuid := public._equipe_por_nome(coalesce(nullif(p_data->>'nextStepResp', ''), nullif(p_data->>'resp', '')));
  v_fechado boolean := coalesce(p_data->>'stage', '') in ('Fechado', 'Perdido', 'Sem resposta') or coalesce(p_data->>'priority', '') = 'Descartar';
begin
  if v_titulo is null then return; end if;
  begin
    if coalesce(p_data->>'nextStepDate', '') ~ '^\d{4}-\d{2}-\d{2}$' then v_data := (p_data->>'nextStepDate')::date; end if;
  exception when others then v_data := null;
  end;
  insert into public.tarefas (titulo, responsavel, vence_em, lead_id, origem, status, feito_em, criado_por)
  values (v_titulo, v_resp, v_data, p_id, 'passo:' || p_id,
          case when v_fechado then 'feito' else 'a_fazer' end,
          case when v_fechado then now() end, null)
  on conflict (origem) do update
    set titulo = excluded.titulo, vence_em = excluded.vence_em,
        responsavel = coalesce(excluded.responsavel, public.tarefas.responsavel),
        -- passo novo (texto diferente) reabre a tarefa; o mesmo passo mantém o status que a equipe deu
        status = case when public.tarefas.titulo is distinct from excluded.titulo then 'a_fazer' else public.tarefas.status end,
        feito_em = case when public.tarefas.titulo is distinct from excluded.titulo then null else public.tarefas.feito_em end,
        atualizado_em = now();
end $$;
revoke all on function public._passo_para_tarefa(text, jsonb) from public, anon, authenticated;

-- Agentes (prospecção, OpenBot) continuam gravando nextStep no lead: o gatilho leva para Tarefas.
create or replace function public._lead_passo_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT'
     or (new.data->>'nextStep') is distinct from (old.data->>'nextStep')
     or (new.data->>'nextStepDate') is distinct from (old.data->>'nextStepDate')
     or (new.data->>'nextStepResp') is distinct from (old.data->>'nextStepResp') then
    -- Um dado ruim no próximo passo (ex.: data 2026-02-31) nunca pode impedir o agente ou a equipe de salvar o lead.
    begin
      perform public._passo_para_tarefa(new.id, new.data);
    exception when others then
      null;
    end;
  end if;
  return new;
end $$;
revoke all on function public._lead_passo_trg() from public, anon, authenticated;
drop trigger if exists lead_passo_para_tarefa on public.leads;
create trigger lead_passo_para_tarefa after insert or update of data on public.leads
  for each row execute function public._lead_passo_trg();

-- Migração dos próximos passos que já existem (pula os que já viraram tarefa).
do $$ declare r record; begin
  for r in select l.id, l.data from public.leads l
           where nullif(trim(coalesce(l.data->>'nextStep', '')), '') is not null
             and not exists (select 1 from public.tarefas t where t.origem = 'passo:' || l.id)
  loop perform public._passo_para_tarefa(r.id, r.data); end loop;
end $$;

grant select, insert, update, delete on public.tarefas to authenticated;

-- Conferência: quantas tarefas vieram dos leads e quantas estão abertas.
select count(*) filter (where origem like 'passo:%') as vindas_dos_leads,
       count(*) filter (where feito_em is null) as abertas,
       count(*) as total
from public.tarefas;
