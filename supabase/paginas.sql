-- PÃ¡ginas criadas: espelho de metadados do projeto webcode-sites.
-- DependÃªncias: contratos.sql, revisoes.sql (sync_config, revisoes_sync_chave, pg_net).
-- Esta integraÃ§Ã£o nunca apaga dados do cliente: a aÃ§Ã£o sÃ³ suspende site e painel.

create table if not exists public.paginas_cache (
  slug text primary key check (slug ~ '^[a-z0-9-]+$'),
  nome text not null,
  criado_em timestamptz not null,
  acessos bigint not null default 0 check (acessos >= 0),
  status text not null check (status in ('previa', 'ativo', 'suspenso', 'removido')),
  dominio text,
  atualizado_em timestamptz not null default now()
);
alter table public.paginas_cache enable row level security;
drop policy if exists "equipe lÃª pÃ¡ginas" on public.paginas_cache;
create policy "equipe lÃª pÃ¡ginas" on public.paginas_cache for select to authenticated using ((select public.is_equipe()));
revoke all on public.paginas_cache from anon;
grant select on public.paginas_cache to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.paginas_cache; exception when duplicate_object then null; end;
end $$;

-- Callback do webcode-sites. A funÃ§Ã£o aceita sÃ³ a chave cuja versÃ£o em hash estÃ¡ em revisoes_sync_chave.
create or replace function public.paginas_receber(p_chave text, p_paginas jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare h text; x jsonb; v_slug text;
begin
  select hash into h from public.revisoes_sync_chave where id = 1;
  if h is null or p_chave is null or encode(extensions.digest(p_chave, 'sha256'), 'hex') <> h then
    return jsonb_build_object('ok', false, 'erro', 'chave invÃ¡lida');
  end if;
  if jsonb_typeof(p_paginas) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'erro', 'lista invÃ¡lida');
  end if;
  for x in select value from jsonb_array_elements(p_paginas) loop
    v_slug := lower(trim(x->>'slug'));
    if v_slug is null or v_slug !~ '^[a-z0-9-]+$' or nullif(trim(x->>'nome'), '') is null
       or coalesce(x->>'acessos', '') !~ '^[0-9]+$'
       or coalesce(x->>'status', '') not in ('previa', 'ativo', 'suspenso', 'removido')
       or nullif(x->>'criado_em', '') is null then
      return jsonb_build_object('ok', false, 'erro', 'registro invÃ¡lido');
    end if;
    insert into public.paginas_cache as p (slug, nome, criado_em, acessos, status, dominio, atualizado_em)
    values (v_slug, left(x->>'nome', 200), (x->>'criado_em')::timestamptz,
      (x->>'acessos')::bigint, x->>'status', nullif(left(x->>'dominio', 253), ''), now())
    on conflict (slug) do update set nome = excluded.nome, criado_em = excluded.criado_em,
      acessos = excluded.acessos, status = excluded.status, dominio = excluded.dominio, atualizado_em = now();
  end loop;
  delete from public.paginas_cache where slug not in (select lower(trim(item.value->>'slug')) from jsonb_array_elements(p_paginas) as item(value));
  return jsonb_build_object('ok', true, 'quantidade', jsonb_array_length(p_paginas));
end $$;
revoke all on function public.paginas_receber(text, jsonb) from public;
grant execute on function public.paginas_receber(text, jsonb) to anon, authenticated;

-- Solicita uma sincronizaÃ§Ã£o do painel. Os dados chegam ao cache via callback assÃ­ncrono.
create or replace function public.paginas_sincronizar()
returns bigint language plpgsql security definer set search_path = public, net as $$
declare cfg record; req bigint;
begin
  if not public.is_equipe() then raise exception 'sem permissÃ£o'; end if;
  select * into cfg from public.sync_config where id = 1;
  if cfg.id is null then raise exception 'sincronizaÃ§Ã£o com o painel nÃ£o configurada'; end if;
  select net.http_post(
    url := rtrim(cfg.url, '/') || '/rest/v1/rpc/crm_paginas_enviar',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', cfg.anon_key, 'Authorization', 'Bearer ' || cfg.anon_key),
    body := jsonb_build_object('p_chave', cfg.chave)
  ) into req;
  return req;
end $$;

-- Oculta ou restaura a pÃ¡gina e o painel em webcode-sites. O RPC remoto recusa clientes com contrato.
create or replace function public.paginas_mudar_status(p_slug text, p_status text)
returns bigint language plpgsql security definer set search_path = public, net as $$
declare cfg record; req bigint; s text := lower(trim(p_slug));
begin
  if not public.is_equipe() then raise exception 'sem permissÃ£o'; end if;
  if s !~ '^[a-z0-9-]+$' or p_status not in ('removido', 'restaurar') then raise exception 'pedido invÃ¡lido'; end if;
  select * into cfg from public.sync_config where id = 1;
  if cfg.id is null then raise exception 'sincronizaÃ§Ã£o com o painel nÃ£o configurada'; end if;
  select net.http_post(
    url := rtrim(cfg.url, '/') || '/rest/v1/rpc/crm_pagina_status',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', cfg.anon_key, 'Authorization', 'Bearer ' || cfg.anon_key),
    body := jsonb_build_object('p_chave', cfg.chave, 'p_slug', s, 'p_status', p_status)
  ) into req;
  return req;
end $$;

revoke all on function public.paginas_sincronizar(), public.paginas_mudar_status(text, text) from public, anon;
grant execute on function public.paginas_sincronizar(), public.paginas_mudar_status(text, text) to authenticated;

