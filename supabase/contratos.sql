-- Contratos ativos: cada negócio fechado vira um contrato com mensalidades.
-- Fonte da verdade do contrato. O resumo vai para o painel do cliente (Supabase webcode-sites)
-- pela função contrato_receber de lá, chamada daqui pelo pg_net com uma chave secreta
-- (tabela sync_config, que ninguém lê pelo navegador).

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Planos (preços ficam só no banco, atrás do login) ------------------------------------
create table if not exists public.planos (
  id text primary key,
  nome text not null,
  setup numeric not null default 0,
  mensalidade numeric not null default 0,
  meses int not null default 6,
  ativo boolean not null default true,
  ordem int not null default 0
);
insert into public.planos (id, nome, setup, mensalidade, meses, ordem)
values ('padrao', 'Site + painel (padrão)', 990, 159, 6, 0)
on conflict (id) do nothing;

-- Contratos -------------------------------------------------------------------------------
create table if not exists public.contratos (
  id uuid primary key default gen_random_uuid(),
  lead_id text,
  cliente text not null,
  responsavel text,
  whatsapp text,
  email text,
  cliente_slug text,
  plano text,
  setup numeric not null default 0,
  mensalidade numeric not null default 0,
  inicio date not null default current_date,
  meses int not null default 6 check (meses > 0),
  dia_vencimento int not null default 10 check (dia_vencimento between 1 and 31),
  aviso_dias int not null default 15 check (aviso_dias between 0 and 120),
  forma_pagamento text,
  status text not null default 'ativo' check (status in ('ativo','suspenso','encerrado')),
  notas text,
  criado_em timestamptz not null default now(),
  criado_por uuid default auth.uid(),
  atualizado_em timestamptz not null default now()
);
create index if not exists contratos_lead on public.contratos (lead_id);

create table if not exists public.pagamentos (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos on delete cascade,
  tipo text not null check (tipo in ('setup','mensalidade','avulso')),
  parcela int,
  vencimento date not null,
  valor numeric not null,
  pago_em date,
  forma text,
  confirmado_por uuid,
  confirmado_em timestamptz,
  notas text
);
create index if not exists pagamentos_contrato on public.pagamentos (contrato_id, vencimento);

create table if not exists public.contrato_eventos (
  id bigint generated always as identity primary key,
  contrato_id uuid not null references public.contratos on delete cascade,
  tipo text not null,
  detalhe text,
  por uuid default auth.uid(),
  em timestamptz not null default now()
);
create index if not exists contrato_eventos_contrato on public.contrato_eventos (contrato_id, em desc);

alter table public.planos enable row level security;
alter table public.contratos enable row level security;
alter table public.pagamentos enable row level security;
alter table public.contrato_eventos enable row level security;
create policy "equipe le e grava planos" on public.planos for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
create policy "equipe le e grava contratos" on public.contratos for all to authenticated
  using ((select public.is_equipe())) with check ((select public.is_equipe()));
create policy "equipe le pagamentos" on public.pagamentos for select to authenticated using ((select public.is_equipe()));
create policy "equipe le eventos" on public.contrato_eventos for select to authenticated using ((select public.is_equipe()));
grant select, insert, update, delete on public.planos to authenticated;
grant select, insert, update on public.contratos to authenticated;
grant select on public.pagamentos, public.contrato_eventos to authenticated;
do $$ begin
  begin alter publication supabase_realtime add table public.contratos; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.pagamentos; exception when duplicate_object then null; end;
end $$;

-- Data de vencimento de uma parcela, respeitando meses curtos (dia 31 vira 30/28...).
create or replace function public._venc(base date, n int, dia int) returns date
language sql immutable set search_path = '' as $$
  select least(
    (date_trunc('month', base) + make_interval(months => n))::date + (dia - 1),
    ((date_trunc('month', base) + make_interval(months => n + 1))::date - 1)
  );
$$;

-- Resumo calculado de cada contrato ---------------------------------------------------------
create or replace view public.contratos_resumo with (security_invoker = true) as
select c.*,
  (c.inicio + make_interval(months => c.meses))::date as fim,
  ((c.inicio + make_interval(months => c.meses))::date - current_date) as dias_restantes,
  pv.vencimento as proximo_vencimento,
  pv.valor as proximo_valor,
  up.pago_em as ultimo_pagamento,
  coalesce(at.qtd, 0) as parcelas_atrasadas,
  coalesce(at.total, 0) as valor_atrasado,
  coalesce(current_date - at.mais_antiga, 0) as dias_atraso,
  coalesce(pg.total, 0) as total_pago,
  case when c.status <> 'ativo' then c.status
       when coalesce(at.qtd, 0) > 0 then 'em_atraso'
       else 'ativo' end as situacao
from public.contratos c
left join lateral (select p.vencimento, p.valor from public.pagamentos p
  where p.contrato_id = c.id and p.pago_em is null order by p.vencimento limit 1) pv on true
left join lateral (select max(p.pago_em) pago_em from public.pagamentos p where p.contrato_id = c.id) up on true
left join lateral (select count(*) qtd, sum(p.valor) total, min(p.vencimento) mais_antiga from public.pagamentos p
  where p.contrato_id = c.id and p.pago_em is null and p.vencimento < current_date) at on true
left join lateral (select sum(p.valor) total from public.pagamentos p where p.contrato_id = c.id and p.pago_em is not null) pg on true;
grant select on public.contratos_resumo to authenticated;

-- Sincronização com o painel do cliente ------------------------------------------------------
create table if not exists public.sync_config (
  id int primary key default 1 check (id = 1),
  url text not null,          -- https://<projeto webcode-sites>.supabase.co
  anon_key text not null,     -- chave pública (anon) do webcode-sites
  chave text not null         -- segredo compartilhado; lá fica só o hash
);
alter table public.sync_config enable row level security;
revoke all on public.sync_config from anon, authenticated;

create table if not exists public.sync_log (
  id bigint generated always as identity primary key,
  contrato_id uuid not null references public.contratos on delete cascade,
  request_id bigint,
  em timestamptz not null default now()
);
create index if not exists sync_log_contrato on public.sync_log (contrato_id, id desc);
alter table public.sync_log enable row level security;
revoke all on public.sync_log from anon, authenticated;

create or replace function public._contrato_sync(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record; cfg record; req bigint;
begin
  select * into cfg from public.sync_config where id = 1;
  select * into r from public.contratos_resumo where id = cid;
  if cfg is null or r is null or coalesce(trim(r.cliente_slug), '') = '' then return; end if;
  select net.http_post(
    url := cfg.url || '/rest/v1/rpc/contrato_receber',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', cfg.anon_key, 'Authorization', 'Bearer ' || cfg.anon_key),
    body := jsonb_build_object('p_chave', cfg.chave, 'p_dados', jsonb_build_object(
      'crm_id', r.id, 'slug', lower(trim(r.cliente_slug)), 'plano', r.plano, 'setup', r.setup, 'mensalidade', r.mensalidade,
      'inicio', r.inicio, 'meses', r.meses, 'fim', r.fim, 'dia_vencimento', r.dia_vencimento,
      'proximo_vencimento', r.proximo_vencimento, 'proximo_valor', r.proximo_valor, 'ultimo_pagamento', r.ultimo_pagamento,
      'em_atraso', r.parcelas_atrasadas > 0, 'dias_atraso', r.dias_atraso, 'status', r.situacao,
      'aviso_dias', r.aviso_dias, 'forma_pagamento', r.forma_pagamento))
  ) into req;
  insert into public.sync_log (contrato_id, request_id) values (cid, req);
end $$;
revoke execute on function public._contrato_sync(uuid) from public, anon, authenticated;

create or replace function public._contratos_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    insert into public.contrato_eventos (contrato_id, tipo, detalhe)
    values (new.id, 'status', old.status || ' → ' || new.status);
  end if;
  perform public._contrato_sync(new.id);
  return new;
end $$;
create or replace trigger contratos_sync after update on public.contratos
  for each row execute function public._contratos_trg();

create or replace function public._contratos_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.atualizado_em := now(); return new; end $$;
create or replace trigger contratos_touch before update on public.contratos
  for each row execute function public._contratos_touch();

-- Situação da última sincronização de cada contrato (para a tela do CRM).
create or replace function public.contratos_sync_status()
returns table (contrato_id uuid, em timestamptz, ok boolean, erro text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  return query
  select distinct on (l.contrato_id) l.contrato_id, l.em,
    case when h.id is null then null
         else h.status_code between 200 and 299 and coalesce((h.content::jsonb->>'ok')::boolean, false) end,
    case when h.id is null then null
         when h.status_code not between 200 and 299 then coalesce(h.error_msg, 'HTTP ' || h.status_code)
         else h.content::jsonb->>'erro' end
  from public.sync_log l left join net._http_response h on h.id = l.request_id
  order by l.contrato_id, l.id desc;
end $$;
revoke execute on function public.contratos_sync_status() from public, anon;
grant execute on function public.contratos_sync_status() to authenticated;

-- Ações do CRM -------------------------------------------------------------------------------
-- Fechar negócio: cria o contrato, a cobrança do setup e as mensalidades, e move o lead para "Fechado".
create or replace function public.fechar_negocio(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; ini date; prim date; n int; dia int; i int;
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  ini := coalesce((p->>'inicio')::date, current_date);
  n := coalesce((p->>'meses')::int, 6);
  prim := coalesce((p->>'primeira_mensalidade')::date, (ini + interval '1 month')::date);
  dia := coalesce((p->>'dia_vencimento')::int, extract(day from prim)::int);
  insert into public.contratos (lead_id, cliente, responsavel, whatsapp, email, cliente_slug, plano, setup, mensalidade,
    inicio, meses, dia_vencimento, aviso_dias, forma_pagamento, notas)
  values (nullif(p->>'lead_id', ''), p->>'cliente', p->>'responsavel', p->>'whatsapp', p->>'email',
    nullif(lower(trim(p->>'cliente_slug')), ''), p->>'plano', coalesce((p->>'setup')::numeric, 0),
    coalesce((p->>'mensalidade')::numeric, 0), ini, n, dia, coalesce((p->>'aviso_dias')::int, 15),
    p->>'forma_pagamento', p->>'notas')
  returning id into cid;
  if coalesce((p->>'setup')::numeric, 0) > 0 then
    insert into public.pagamentos (contrato_id, tipo, vencimento, valor, pago_em, forma, confirmado_por, confirmado_em)
    values (cid, 'setup', ini, (p->>'setup')::numeric,
      case when coalesce((p->>'setup_pago')::boolean, false) then ini end,
      case when coalesce((p->>'setup_pago')::boolean, false) then p->>'forma_pagamento' end,
      case when coalesce((p->>'setup_pago')::boolean, false) then auth.uid() end,
      case when coalesce((p->>'setup_pago')::boolean, false) then now() end);
  end if;
  if coalesce((p->>'mensalidade')::numeric, 0) > 0 then
    for i in 0 .. n - 1 loop
      insert into public.pagamentos (contrato_id, tipo, parcela, vencimento, valor)
      values (cid, 'mensalidade', i + 1, public._venc(prim, i, dia), (p->>'mensalidade')::numeric);
    end loop;
  end if;
  insert into public.contrato_eventos (contrato_id, tipo, detalhe)
  values (cid, 'criado', coalesce(p->>'plano', '') || ' · ' || n || ' meses');
  if nullif(p->>'lead_id', '') is not null then
    update public.leads set data = data || jsonb_build_object('stage', 'Fechado', 'contratoId', cid, 'updatedAt', now()),
      updated_at = now() where id = p->>'lead_id';
  end if;
  update public.contratos set atualizado_em = now() where id = cid; -- dispara a sincronização com tudo pronto
  return cid;
end $$;

create or replace function public.confirmar_pagamento(pid uuid, p_pago_em date default current_date, p_forma text default null)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  update public.pagamentos set pago_em = coalesce(p_pago_em, current_date), forma = coalesce(p_forma, forma),
    confirmado_por = auth.uid(), confirmado_em = now()
  where id = pid returning contrato_id into cid;
  if cid is null then raise exception 'pagamento não encontrado'; end if;
  insert into public.contrato_eventos (contrato_id, tipo, detalhe)
  select cid, 'pagamento', tipo || coalesce(' ' || parcela, '') || ' · R$ ' || valor || ' em ' || to_char(pago_em, 'DD/MM/YYYY')
  from public.pagamentos where id = pid;
  update public.contratos set atualizado_em = now() where id = cid;
end $$;

create or replace function public.desfazer_pagamento(pid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  update public.pagamentos set pago_em = null, confirmado_por = null, confirmado_em = null
  where id = pid returning contrato_id into cid;
  if cid is null then raise exception 'pagamento não encontrado'; end if;
  insert into public.contrato_eventos (contrato_id, tipo, detalhe)
  select cid, 'pagamento desfeito', tipo || coalesce(' ' || parcela, '') from public.pagamentos where id = pid;
  update public.contratos set atualizado_em = now() where id = cid;
end $$;

-- Renovar: soma meses ao contrato e gera as mensalidades seguintes (valor novo opcional).
create or replace function public.renovar_contrato(cid uuid, p_meses int default 6, p_mensalidade numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare c record; ult record; i int; val numeric;
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if p_meses is null or p_meses < 1 then raise exception 'meses inválido'; end if;
  select * into c from public.contratos where id = cid for update;
  if c is null then raise exception 'contrato não encontrado'; end if;
  val := coalesce(p_mensalidade, c.mensalidade);
  select vencimento, parcela into ult from public.pagamentos
    where contrato_id = cid and tipo = 'mensalidade' order by vencimento desc limit 1;
  for i in 1 .. p_meses loop
    insert into public.pagamentos (contrato_id, tipo, parcela, vencimento, valor)
    values (cid, 'mensalidade', coalesce(ult.parcela, 0) + i,
      public._venc(coalesce(ult.vencimento, (c.inicio + make_interval(months => c.meses))::date), case when ult.vencimento is null then i - 1 else i end, c.dia_vencimento), val);
  end loop;
  insert into public.contrato_eventos (contrato_id, tipo, detalhe)
  values (cid, 'renovado', '+' || p_meses || ' meses · R$ ' || val || '/mês');
  update public.contratos set meses = meses + p_meses, mensalidade = val,
    status = case when status = 'encerrado' then 'ativo' else status end where id = cid;
end $$;

create or replace function public.contrato_ressincronizar(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  perform public._contrato_sync(cid);
end $$;

revoke execute on function public.fechar_negocio(jsonb), public.confirmar_pagamento(uuid, date, text),
  public.desfazer_pagamento(uuid), public.renovar_contrato(uuid, int, numeric), public.contrato_ressincronizar(uuid) from public, anon;
grant execute on function public.fechar_negocio(jsonb), public.confirmar_pagamento(uuid, date, text),
  public.desfazer_pagamento(uuid), public.renovar_contrato(uuid, int, numeric), public.contrato_ressincronizar(uuid) to authenticated;

-- Todo dia às 9h (Brasília) reenvia os contratos ao painel: atraso e dias restantes mudam com o calendário.
create or replace function public._contratos_sync_diario() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.contratos where coalesce(cliente_slug, '') <> '' loop
    perform public._contrato_sync(r.id);
  end loop;
end $$;
revoke execute on function public._contratos_sync_diario() from public, anon, authenticated;
select cron.schedule('contratos-sync-diario', '0 12 * * *', 'select public._contratos_sync_diario()');

-- Depois de rodar, configure a sincronização (uma vez, no SQL Editor):
-- insert into public.sync_config (url, anon_key, chave) values ('https://wfcstckpxyjldsajnixn.supabase.co', '<anon key>', '<segredo>');
-- e no webcode-sites: insert into public.contrato_sync_chave (hash) values (encode(extensions.digest('<segredo>', 'sha256'), 'hex'));
