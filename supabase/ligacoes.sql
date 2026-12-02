-- Ligações no card do lead: anotações (com data e autor) e gravações de áudio.
-- Só cria coisas novas: não mexe em leads, contratos nem nas outras tabelas.
-- Rode no SQL Editor do Supabase do CRM. Pode rodar de novo sem estragar nada.
-- Depende de public.is_equipe() (schema.sql).

-- Anotações ---------------------------------------------------------------------------------
create table if not exists public.ligacao_notas (
  id uuid primary key default gen_random_uuid(),
  lead_id text not null,
  gravacao_id uuid,
  texto text not null default '',
  autor uuid default auth.uid() references auth.users (id) on delete set null,
  autor_nome text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists ligacao_notas_lead on public.ligacao_notas (lead_id, criado_em desc);

-- Gravações: o áudio fica no Storage (bucket privado "ligacoes"), aqui ficam os dados.
-- Durante a gravação o navegador sobe o áudio em partes (pasta <lead>/<id>/partes/);
-- ao parar, junta tudo em um arquivo só (caminho) e apaga as partes.
-- status: gravando (ainda chegando partes ou a aba fechou no meio), pronta.
create table if not exists public.gravacoes (
  id uuid primary key default gen_random_uuid(),
  lead_id text not null,
  status text not null default 'gravando' check (status in ('gravando', 'pronta')),
  caminho text,             -- arquivo final no bucket, ex.: SOL-PVH-001/<id>/ligacao.webm
  mime text,
  ext text,
  partes int not null default 0,
  duracao_s int not null default 0,
  tamanho bigint not null default 0,
  autor uuid default auth.uid() references auth.users (id) on delete set null,
  autor_nome text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists gravacoes_lead on public.gravacoes (lead_id, criado_em desc);

-- Acesso: só a equipe ----------------------------------------------------------------------
alter table public.ligacao_notas enable row level security;
alter table public.gravacoes enable row level security;
drop policy if exists "equipe le e grava ligacao_notas" on public.ligacao_notas;
create policy "equipe le e grava ligacao_notas" on public.ligacao_notas for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
drop policy if exists "equipe le e grava gravacoes" on public.gravacoes;
create policy "equipe le e grava gravacoes" on public.gravacoes for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
-- Tabelas criadas pelo SQL Editor/migration neste projeto não recebem GRANT sozinhas.
grant select, insert, update, delete on public.ligacao_notas to authenticated;
grant select, insert, update, delete on public.gravacoes to authenticated;
revoke all on public.ligacao_notas from anon;
revoke all on public.gravacoes from anon;

-- Bucket privado do áudio (até 50 MB por arquivo: ~3 h de ligação a 32 kbps) ----------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ligacoes', 'ligacoes', false, 52428800,
        array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'video/webm', 'video/mp4', 'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "equipe le ligacoes" on storage.objects;
create policy "equipe le ligacoes" on storage.objects for select to authenticated
  using (bucket_id = 'ligacoes' and (select public.is_equipe()));
drop policy if exists "equipe envia ligacoes" on storage.objects;
create policy "equipe envia ligacoes" on storage.objects for insert to authenticated
  with check (bucket_id = 'ligacoes' and (select public.is_equipe()));
drop policy if exists "equipe atualiza ligacoes" on storage.objects;
create policy "equipe atualiza ligacoes" on storage.objects for update to authenticated
  using (bucket_id = 'ligacoes' and (select public.is_equipe()))
  with check (bucket_id = 'ligacoes' and (select public.is_equipe()));
drop policy if exists "equipe apaga ligacoes" on storage.objects;
create policy "equipe apaga ligacoes" on storage.objects for delete to authenticated
  using (bucket_id = 'ligacoes' and (select public.is_equipe()));
