-- CRM WebCode: rode isto uma vez no SQL Editor do Supabase (antes do seed.sql).
create table if not exists public.leads (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.runs (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Só usuários logados (criados por você em Authentication > Users) leem e gravam.
alter table public.leads enable row level security;
alter table public.runs  enable row level security;

drop policy if exists "equipe le e grava leads" on public.leads;
create policy "equipe le e grava leads" on public.leads
  for all to authenticated using (true) with check (true);

drop policy if exists "equipe le e grava runs" on public.runs;
create policy "equipe le e grava runs" on public.runs
  for all to authenticated using (true) with check (true);

-- Atualização em tempo real na tela (quando o sócio ou um agente muda um lead).
do $$ begin
  begin alter publication supabase_realtime add table public.leads; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.runs;  exception when duplicate_object then null; end;
end $$;

-- Lista da equipe: só quem está aqui lê e grava, mesmo que alguém crie conta sozinho.
create table if not exists public.equipe (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text,
  created_at timestamptz not null default now()
);
alter table public.equipe enable row level security;
create policy "membro ve a equipe" on public.equipe for select to authenticated using (user_id = (select auth.uid()));
create or replace function public.is_equipe() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.equipe where user_id = (select auth.uid()));
$$;
revoke all on function public.is_equipe() from public, anon;
grant execute on function public.is_equipe() to authenticated;
alter policy "equipe le e grava leads" on public.leads using ((select public.is_equipe())) with check ((select public.is_equipe()));
alter policy "equipe le e grava runs" on public.runs using ((select public.is_equipe())) with check ((select public.is_equipe()));
-- Para liberar alguém: insert into public.equipe (user_id, nome) select id, 'Nome' from auth.users where email = 'email@dominio';

-- Permissões de tabela (o RLS acima decide quais linhas cada um vê).
grant select, insert, update, delete on public.leads, public.runs to authenticated;
grant select on public.equipe to authenticated;
