-- Ponte explícita lead -> slug do site (ficha do lead no CRM, antes da venda).
-- O slug NÃO é derivado do nome, de config.slug nem da URL de prévia: cada vínculo é curado aqui e
-- só entra se o lead existe. Conferido em 2026-12-03 contra acesso_pagina (webcode-sites):
--   stucco-moveis: o único sinal é o previewUrl do lead (/stucco-moveis); o config.slug é outro
--   ("stucco-moveis-planejados"). Vínculo confirmado pela URL exata; revisar se o Rafael disser o contrário.
-- Só a equipe (is_equipe) lê ou altera.

create table if not exists public.acesso_lead_slug (
  lead_id     text primary key references public.leads(id) on delete cascade,
  slug        text not null unique check (slug ~ '^[a-z0-9-]+$'),
  validado_em timestamptz not null default now()
);

alter table public.acesso_lead_slug enable row level security;
revoke all on public.acesso_lead_slug from anon;
-- Leitura para a equipe logada (a RLS abaixo filtra por is_equipe). Sem este grant a leitura dá 403.
grant select on public.acesso_lead_slug to authenticated;

drop policy if exists "acesso_lead_slug: equipe" on public.acesso_lead_slug;
create policy "acesso_lead_slug: equipe" on public.acesso_lead_slug
  for all to authenticated
  using (is_equipe()) with check (is_equipe());

-- Seed curado: só entra linha cujo lead existe (join em leads).
insert into public.acesso_lead_slug (lead_id, slug)
select v.lead_id, v.slug
from (values
  ('ARQ-PPB-001', 'daniele-galante-arquitetura'),
  ('ARQ-PVH-001', 'mn-arquitetura'),
  ('MAR-RBR-001', 'zanatta-design'),
  ('MAR-SJP-001', 'stucco-moveis'),
  ('SOL-PPB-001', 'lf-energia-solar'),
  ('SOL-PVH-001', 'meta-sun'),
  ('SOL-PVH-002', 'js-energia-solar'),
  ('SOL-RBR-001', 'brave-energia-solar')
) as v(lead_id, slug)
join public.leads l on l.id = v.lead_id
on conflict (lead_id) do nothing;

do $$
begin
  if (select count(*) from public.acesso_lead_slug) <> 8 then
    raise exception 'acesso_lead_slug: esperado 8 vínculos, veio outro número (algum lead não existe)';
  end if;
end $$;
