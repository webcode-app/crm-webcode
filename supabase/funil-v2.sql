-- Funil v2: 6 etapas-chave + marcos como etiquetas + sequência padrão de tarefas.
-- Rode no SQL Editor do Supabase do CRM (projeto chhbavxlemczpaqmlzin), depois de tarefas-v2.sql.
-- Seguro e repetível: não apaga nada. A etapa antiga fica guardada em data.etapaAntiga e vira etiqueta (data.tags).
--
-- Etapas novas:  Novo → Em contato → Reunião → Proposta → Fechado | Perdido
-- De → para:     Coletado → Novo · Site gerado → Novo + "Site pronto"
--                Abordado → Em contato · Respondeu → Em contato + "Respondeu" · Viu o site → Em contato + "Respondeu" + "Viu o site"
--                Reunião marcada → Reunião · Proposta enviada → Proposta · Sem resposta → Perdido + "Sem resposta"
-- Agentes que ainda gravarem os nomes antigos são convertidos sozinhos pelo gatilho lead_funil_v2.

-- 1) Conversão de etapa antiga para nova + etiquetas ------------------------------------------
create or replace function public._funil_v2_normaliza(d jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  s text := coalesce(nullif(d->>'stage', ''), 'Novo');
  novo text; tags jsonb := coalesce(d->'tags', '[]'::jsonb); add text[] := '{}';
begin
  if jsonb_typeof(tags) <> 'array' then tags := '[]'::jsonb; end if;
  case s
    when 'Coletado' then novo := 'Novo';
    when 'Site gerado' then novo := 'Novo'; add := array['Site pronto'];
    when 'Abordado' then novo := 'Em contato';
    when 'Respondeu' then novo := 'Em contato'; add := array['Respondeu'];
    when 'Viu o site' then novo := 'Em contato'; add := array['Respondeu', 'Viu o site'];
    when 'Reunião marcada' then novo := 'Reunião';
    when 'Proposta enviada' then novo := 'Proposta';
    when 'Sem resposta' then novo := 'Perdido'; add := array['Sem resposta'];
    else novo := s;
  end case;
  if coalesce(d->>'previewUrl', '') like 'https://%' and not tags ? 'Site pronto' then add := array_append(add, 'Site pronto'); end if;
  for i in 1 .. coalesce(array_length(add, 1), 0) loop
    if not tags ? add[i] then tags := tags || to_jsonb(add[i]); end if;
  end loop;
  d := d || jsonb_build_object('stage', novo, 'tags', tags);
  if novo is distinct from s then d := d || jsonb_build_object('etapaAntiga', s); end if;
  return d;
end $$;

-- 2) Sequências padrão de tarefas (editáveis aqui) -------------------------------------------
create table if not exists public.sequencias (
  id serial primary key,
  etapa text not null,            -- etapa em que o lead entra (Novo = quando o lead é criado)
  ordem int not null,
  titulo text not null,
  responsavel_nome text,          -- nome igual ao da tabela equipe (Rafael, Pedro, WebCode)
  dias int not null default 0,    -- prazo: dias depois da entrada na etapa
  ativo boolean not null default true,
  unique (etapa, ordem)
);
alter table public.sequencias enable row level security;
drop policy if exists "equipe le e grava sequencias" on public.sequencias;
create policy "equipe le e grava sequencias" on public.sequencias for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
grant select, insert, update, delete on public.sequencias to authenticated;
grant usage on sequence public.sequencias_id_seq to authenticated;

insert into public.sequencias (etapa, ordem, titulo, responsavel_nome, dias) values
  ('Novo', 1, 'Gerar o site de prévia', 'WebCode', 1),
  ('Novo', 2, '1º contato: ligar e mandar o link do site no WhatsApp', 'Pedro', 2),
  ('Novo', 3, 'Follow-up 1: perguntar se viu o site', 'Pedro', 4),
  ('Novo', 4, 'Follow-up 2: oferecer horário para reunião', 'Pedro', 7),
  ('Novo', 5, 'Última tentativa (ou marcar como Perdido)', 'Pedro', 14),
  ('Reunião', 1, 'Confirmar a reunião no dia', 'Pedro', 0),
  ('Reunião', 2, 'Fazer a reunião e apresentar o site', 'Rafael', 1),
  ('Reunião', 3, 'Enviar a proposta', 'Rafael', 2),
  ('Proposta', 1, 'Follow-up da proposta', 'Rafael', 2),
  ('Proposta', 2, 'Fechar negócio ou marcar como Perdido', 'Rafael', 5)
on conflict (etapa, ordem) do nothing;

-- Cria as tarefas da sequência de uma etapa para um lead (chave única: seq:<lead>:<etapa>:<ordem>).
create or replace function public._sequencia_criar(p_lead text, p_etapa text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tarefas (titulo, responsavel, vence_em, lead_id, origem, status, criado_por)
  select q.titulo, public._equipe_por_nome(q.responsavel_nome), (now() at time zone 'America/Porto_Velho')::date + q.dias,
         p_lead, 'seq:' || p_lead || ':' || q.etapa || ':' || q.ordem, 'a_fazer', null
  from public.sequencias q
  where q.etapa = p_etapa and q.ativo
  on conflict (origem) do nothing;
end $$;
revoke all on function public._sequencia_criar(text, text) from public, anon, authenticated;

-- 3) Gatilhos ----------------------------------------------------------------------------------
-- Antes de gravar: converte etapa antiga (agentes) e garante as etiquetas.
create or replace function public._lead_funil_v2_antes()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.data := public._funil_v2_normaliza(new.data);
  return new;
end $$;
drop trigger if exists lead_funil_v2 on public.leads;
create trigger lead_funil_v2 before insert or update of data on public.leads
  for each row execute function public._lead_funil_v2_antes();

-- Depois de gravar: lead novo ganha a sequência de "Novo"; mudar de etapa cria a sequência da etapa;
-- Ir para Reunião conclui a cadência de "Novo" que sobrou; Fechado ou Perdido conclui todas as da sequência.
create or replace function public._lead_sequencia_depois()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s text := new.data->>'stage'; antes text := case when tg_op = 'UPDATE' then old.data->>'stage' end;
begin
  if current_setting('crm.migrando', true) = '1' then return new; end if;
  if tg_op = 'INSERT' and coalesce(new.data->>'priority', '') <> 'Descartar' and s not in ('Fechado', 'Perdido') then
    perform public._sequencia_criar(new.id, 'Novo');
    if s <> 'Novo' then perform public._sequencia_criar(new.id, s); end if;
  elsif tg_op = 'UPDATE' and s is distinct from antes then
    if s in ('Fechado', 'Perdido') then
      update public.tarefas set status = 'feito', feito_em = now(), atualizado_em = now()
      where lead_id = new.id and origem like 'seq:%' and feito_em is null;
    else
      -- Avançou para Reunião ou Proposta: a cadência das etapas anteriores perde o sentido e é concluída.
      if s in ('Reunião', 'Proposta') then
        update public.tarefas set status = 'feito', feito_em = now(), atualizado_em = now()
        where lead_id = new.id and feito_em is null
          and (origem like 'seq:' || new.id || ':Novo:%' or (s = 'Proposta' and origem like 'seq:' || new.id || ':Reunião:%'));
      end if;
      perform public._sequencia_criar(new.id, s);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lead_sequencia on public.leads;
create trigger lead_sequencia after insert or update of data on public.leads
  for each row execute function public._lead_sequencia_depois();

-- O "passo" antigo trata Sem resposta como encerrado; agora é Perdido (que já estava na lista).

-- 4) Migração dos leads atuais (só os que ainda estão em etapa antiga ou sem etiquetas) -----------
-- Não cria sequência para leads antigos: eles já têm as tarefas que vieram do próximo passo.
begin;
select set_config('crm.migrando', '1', true);
update public.leads set data = public._funil_v2_normaliza(data), updated_at = now()
where data->>'stage' in ('Coletado', 'Site gerado', 'Abordado', 'Respondeu', 'Viu o site', 'Reunião marcada', 'Proposta enviada', 'Sem resposta')
   or data->'tags' is null or data->>'stage' is null;
commit;

-- Conferência
select data->>'stage' as etapa, count(*) as leads from public.leads group by 1 order by 2 desc;
