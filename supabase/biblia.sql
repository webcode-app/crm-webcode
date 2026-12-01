-- Bíblia Comercial: blocos de copy editáveis pelo time (rode uma vez, depois biblia-seed.sql).
create table if not exists public.biblia (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.biblia enable row level security;
drop policy if exists "equipe le e grava biblia" on public.biblia;
create policy "equipe le e grava biblia" on public.biblia
  for all to authenticated using ((select public.is_equipe())) with check ((select public.is_equipe()));
grant select, insert, update, delete on public.biblia to authenticated;
do $$ begin
  begin alter publication supabase_realtime add table public.biblia; exception when duplicate_object then null; end;
end $$;
