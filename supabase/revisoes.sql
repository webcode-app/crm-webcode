-- Pedidos de revisão e créditos dos clientes (fila da equipe).
-- A fonte da verdade fica no Supabase dos sites (webcode-sites): lá o cliente pede pelo painel e o saldo é calculado.
-- Cada mudança lá chega aqui por revisoes_receber (pg_net, chave secreta; aqui fica só o hash).
-- Daqui, a equipe muda o status e concede créditos: as funções gravam aqui na hora (marcado "pendente")
-- e mandam a ação para revisoes_acao de lá, com a chave do contrato (sync_config). A resposta de lá
-- reescreve o espelho e tira o "pendente".

create extension if not exists pg_net;

create table if not exists public.creditos_clientes (
  slug text primary key,
  nome text,
  mensal int not null default 0,
  extra int not null default 0,
  cota int not null default 0,
  custo_normal int,
  custo_urgente int,
  renova_em date,
  movs jsonb not null default '[]',
  pendente boolean not null default false,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.revisoes (
  id uuid primary key,
  cliente_slug text not null,
  cliente_nome text,
  numero int,
  titulo text,
  descricao text,
  prioridade text,
  anexos text[] not null default '{}',
  status text,
  creditos int,
  resposta text,
  autor text,
  criado_em timestamptz,
  atualizado_em timestamptz,
  entregue_em timestamptz,
  pendente boolean not null default false
);
create index if not exists revisoes_status on public.revisoes (status, criado_em desc);

alter table public.creditos_clientes enable row level security;
alter table public.revisoes enable row level security;
create policy "creditos_clientes: equipe lê" on public.creditos_clientes for select to authenticated using ((select public.is_equipe()));
create policy "revisoes: equipe lê" on public.revisoes for select to authenticated using ((select public.is_equipe()));
revoke all on public.creditos_clientes, public.revisoes from anon;
grant select on public.creditos_clientes, public.revisoes to authenticated;
do $$ begin
  begin alter publication supabase_realtime add table public.revisoes; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.creditos_clientes; exception when duplicate_object then null; end;
end $$;

-- Hash da chave que o webcode-sites usa para chamar revisoes_receber. Ninguém lê pelo navegador.
create table if not exists public.revisoes_sync_chave (
  id int primary key default 1 check (id = 1),
  hash text not null
);
alter table public.revisoes_sync_chave enable row level security;
revoke all on public.revisoes_sync_chave from anon, authenticated;

create table if not exists public.revisoes_envios (
  id bigint generated always as identity primary key,
  acao jsonb not null,
  request_id bigint,
  criado_em timestamptz not null default now()
);
alter table public.revisoes_envios enable row level security;
revoke all on public.revisoes_envios from anon, authenticated;

-- Chamado pelo webcode-sites. p_dados: {slug, nome, saldo{...}, movs[], pedidos[]}
create or replace function public.revisoes_receber(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  s jsonb := p_dados->'saldo';
  v_slug text := lower(trim(p_dados->>'slug'));
begin
  select hash into h from public.revisoes_sync_chave where id = 1;
  if h is null or p_chave is null or encode(extensions.digest(p_chave, 'sha256'), 'hex') <> h then
    return jsonb_build_object('ok', false, 'erro', 'chave inválida');
  end if;
  if v_slug is null or v_slug = '' then return jsonb_build_object('ok', false, 'erro', 'sem slug'); end if;

  insert into public.creditos_clientes as c (slug, nome, mensal, extra, cota, custo_normal, custo_urgente, renova_em, movs, pendente, atualizado_em)
  values (v_slug, p_dados->>'nome', coalesce((s->>'mensal')::int, 0), coalesce((s->>'extra')::int, 0), coalesce((s->>'cota')::int, 0),
          (s->>'custo_normal')::int, (s->>'custo_urgente')::int, (s->>'renova_em')::date, coalesce(p_dados->'movs', '[]'), false, now())
  on conflict (slug) do update set nome = excluded.nome, mensal = excluded.mensal, extra = excluded.extra, cota = excluded.cota,
    custo_normal = excluded.custo_normal, custo_urgente = excluded.custo_urgente, renova_em = excluded.renova_em,
    movs = excluded.movs, pendente = false, atualizado_em = now();

  insert into public.revisoes as r (id, cliente_slug, cliente_nome, numero, titulo, descricao, prioridade, anexos, status, creditos,
      resposta, autor, criado_em, atualizado_em, entregue_em, pendente)
  select (x->>'id')::uuid, v_slug, p_dados->>'nome', (x->>'numero')::int, x->>'titulo', x->>'descricao', x->>'prioridade',
      coalesce(array(select jsonb_array_elements_text(x->'anexos')), '{}'), x->>'status', (x->>'creditos')::int,
      x->>'resposta', x->>'autor', (x->>'criado_em')::timestamptz, (x->>'atualizado_em')::timestamptz, (x->>'entregue_em')::timestamptz, false
  from jsonb_array_elements(coalesce(p_dados->'pedidos', '[]')) x
  on conflict (id) do update set cliente_slug = excluded.cliente_slug, cliente_nome = excluded.cliente_nome, numero = excluded.numero,
    titulo = excluded.titulo, descricao = excluded.descricao, prioridade = excluded.prioridade, anexos = excluded.anexos,
    status = excluded.status, creditos = excluded.creditos, resposta = excluded.resposta, autor = excluded.autor,
    criado_em = excluded.criado_em, atualizado_em = excluded.atualizado_em, entregue_em = excluded.entregue_em, pendente = false;

  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.revisoes_receber(text, jsonb) from public;
grant execute on function public.revisoes_receber(text, jsonb) to anon, authenticated;

-- Manda uma ação para o webcode-sites (usa a mesma configuração do contrato).
create or replace function public._revisoes_enviar(p_acao jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  cfg record;
  req bigint;
begin
  select * into cfg from public.sync_config where id = 1;
  if cfg is null then raise exception 'sincronização com o painel não configurada (sync_config)'; end if;
  select net.http_post(
    url := rtrim(cfg.url, '/') || '/rest/v1/rpc/revisoes_acao',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', cfg.anon_key, 'Authorization', 'Bearer ' || cfg.anon_key),
    body := jsonb_build_object('p_chave', cfg.chave, 'p_acao', p_acao)
  ) into req;
  insert into public.revisoes_envios (acao, request_id) values (p_acao, req);
end $$;
revoke execute on function public._revisoes_enviar(jsonb) from public, anon, authenticated;

create or replace function public._equipe_nome() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nome from public.equipe where user_id = auth.uid()), 'WebCode');
$$;
revoke execute on function public._equipe_nome() from public, anon, authenticated;

-- Equipe: muda o status de um pedido (novo, em_andamento, entregue, cancelado) e, se quiser, deixa uma resposta ao cliente.
create or replace function public.revisao_mudar(p_id uuid, p_status text, p_resposta text default null)
returns void language plpgsql security definer set search_path = public as $$
declare acao jsonb;
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if p_status not in ('novo', 'em_andamento', 'entregue', 'cancelado') then raise exception 'status inválido'; end if;
  update public.revisoes set status = p_status, resposta = coalesce(p_resposta, resposta), pendente = true where id = p_id;
  if not found then raise exception 'pedido não encontrado'; end if;
  acao := jsonb_build_object('tipo', 'status', 'id', p_id, 'status', p_status, 'autor', public._equipe_nome());
  if p_resposta is not null then acao := acao || jsonb_build_object('resposta', p_resposta); end if;
  perform public._revisoes_enviar(acao);
end $$;

-- Equipe: concede créditos extras (compra pelo WhatsApp, cortesia) ou ajusta (pode ser negativo).
create or replace function public.creditos_conceder(p_slug text, p_qtd int, p_motivo text default 'compra', p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if p_motivo not in ('compra', 'cortesia', 'ajuste') then raise exception 'motivo inválido'; end if;
  if p_qtd is null or p_qtd = 0 or abs(p_qtd) > 100 then raise exception 'quantidade inválida'; end if;
  if p_qtd < 0 and p_motivo <> 'ajuste' then raise exception 'para tirar créditos use ajuste'; end if;
  insert into public.creditos_clientes (slug, extra, pendente) values (lower(trim(p_slug)), p_qtd, true)
  on conflict (slug) do update set extra = creditos_clientes.extra + p_qtd, pendente = true;
  perform public._revisoes_enviar(jsonb_build_object('tipo', 'conceder', 'slug', lower(trim(p_slug)), 'qtd', p_qtd,
    'motivo', p_motivo, 'obs', p_obs, 'autor', public._equipe_nome()));
end $$;

-- Equipe: pede ao painel que reenvie tudo (ou um cliente).
create or replace function public.revisoes_sincronizar(p_slug text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  perform public._revisoes_enviar(jsonb_build_object('tipo', 'sincronizar') ||
    case when p_slug is null then '{}'::jsonb else jsonb_build_object('slug', lower(trim(p_slug))) end);
end $$;

-- Equipe: últimos envios com erro (para avisar na tela).
create or replace function public.revisoes_envios_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.criado_em desc), '[]'::jsonb) from (
    select e.criado_em, e.acao->>'tipo' as tipo, h.status_code, left(coalesce(h.error_msg, h.content::text), 300) as resposta
    from public.revisoes_envios e left join net._http_response h on h.id = e.request_id
    where public.is_equipe()
    order by e.id desc limit 10) x;
$$;

revoke execute on function public.revisao_mudar(uuid, text, text), public.creditos_conceder(text, int, text, text),
  public.revisoes_sincronizar(text), public.revisoes_envios_status() from public, anon;
grant execute on function public.revisao_mudar(uuid, text, text), public.creditos_conceder(text, int, text, text),
  public.revisoes_sincronizar(text), public.revisoes_envios_status() to authenticated;

-- Configuração (uma vez): no webcode-sites, crm_sync_config recebe a URL e a chave publishable deste projeto
-- e uma chave aleatória; aqui, revisoes_sync_chave recebe o sha256 dela.
