-- Gestão da empresa: tarefas da equipe, financeiro (receitas e despesas avulsas) e metas.
-- Só cria coisas novas: não mexe em leads, contratos, pagamentos nem nas sincronizações com o painel.
-- Rode uma vez no SQL Editor (depois de schema.sql e contratos.sql). Pode rodar de novo sem estragar nada.

-- Lista da equipe (nome de cada membro) para escolher responsável. A tabela equipe só mostra a própria linha.
create or replace function public.equipe_lista()
returns table (user_id uuid, nome text)
language sql stable security definer set search_path = '' as $$
  select e.user_id, coalesce(nullif(e.nome, ''), u.email::text)
  from public.equipe e join auth.users u on u.id = e.user_id
  where public.is_equipe()
  order by 2;
$$;
revoke all on function public.equipe_lista() from public, anon;
grant execute on function public.equipe_lista() to authenticated;

-- Tarefas -------------------------------------------------------------------------------
create table if not exists public.tarefas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) > 0),
  notas text,
  responsavel uuid references auth.users (id) on delete set null,
  vence_em date,
  prioridade text not null default 'normal' check (prioridade in ('normal', 'alta')),
  lead_id text,
  contrato_id uuid references public.contratos (id) on delete set null,
  feito_em timestamptz,
  feito_por uuid,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists tarefas_abertas on public.tarefas (vence_em) where feito_em is null;

-- Financeiro: tudo que não é parcela de contrato (as parcelas continuam em pagamentos) -------
create table if not exists public.lancamentos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('receita', 'despesa')),
  descricao text not null check (length(trim(descricao)) > 0),
  categoria text,
  valor numeric(12, 2) not null check (valor > 0),
  vencimento date not null,
  pago_em date,
  forma text,
  contrato_id uuid references public.contratos (id) on delete set null,
  serie uuid, -- mesmo valor para os lançamentos criados com "repetir todo mês"
  notas text,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now()
);
create index if not exists lancamentos_venc on public.lancamentos (vencimento);

-- Metas ----------------------------------------------------------------------------------
create table if not exists public.metas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (length(trim(titulo)) > 0),
  indicador text not null check (indicador in ('abordados', 'reunioes', 'fechados', 'receita', 'manual')),
  alvo numeric not null check (alvo > 0),
  atual_manual numeric not null default 0,
  inicio date not null default current_date,
  fim date not null,
  responsavel uuid references auth.users (id) on delete set null,
  notas text,
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  check (fim >= inicio)
);

-- Acesso: só a equipe (mesma regra das outras tabelas) ------------------------------------
alter table public.tarefas enable row level security;
alter table public.lancamentos enable row level security;
alter table public.metas enable row level security;
drop policy if exists "equipe le e grava tarefas" on public.tarefas;
create policy "equipe le e grava tarefas" on public.tarefas for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
drop policy if exists "equipe le e grava lancamentos" on public.lancamentos;
create policy "equipe le e grava lancamentos" on public.lancamentos for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
drop policy if exists "equipe le e grava metas" on public.metas;
create policy "equipe le e grava metas" on public.metas for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
grant select, insert, update, delete on public.tarefas, public.lancamentos, public.metas to authenticated;

create or replace function public._tarefas_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end $$;
revoke all on function public._tarefas_touch() from public, anon, authenticated;
drop trigger if exists tarefas_touch on public.tarefas;
create trigger tarefas_touch before update on public.tarefas for each row execute function public._tarefas_touch();

do $$ begin
  begin alter publication supabase_realtime add table public.tarefas; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.lancamentos; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.metas; exception when duplicate_object then null; end;
end $$;
