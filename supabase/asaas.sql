-- Cobrança pelo Asaas (depende de contratos.sql; avisos.sql usa o link de pagamento se existir).
-- Fluxo:
--   1. A equipe cola a chave da API no CRM (asaas_configurar). O banco gera o token do webhook.
--   2. A cada minuto (_asaas_tick): cria o cliente no Asaas (precisa de CPF/CNPJ no contrato) e as
--      cobranças das parcelas que vencem nos próximos N dias (billingType UNDEFINED: o cliente escolhe
--      Pix, boleto ou cartão na página do Asaas). O link (invoiceUrl) fica em pagamentos.asaas_link.
--      Parcela confirmada à mão no CRM vira "recebida em dinheiro" no Asaas, para ele parar de cobrar.
--   3. O Asaas chama https://crm-webcode.vercel.app/api/asaas (api/asaas.js), que repassa para
--      asaas_webhook(token, evento). Pagamento recebido = parcela confirmada sozinha no CRM, e o painel
--      do cliente é atualizado pela sincronização que já existe.
--   4. Todo dia (_contratos_inadimplencia): parcela vencida há mais de N dias suspende o acesso ao
--      painel (o site continua no ar). Quando não sobra nada vencido, o acesso volta sozinho.
-- Tudo aqui é aditivo: só colunas novas, tabelas novas e funções novas.

create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table public.contratos add column if not exists cpf_cnpj text;
alter table public.contratos add column if not exists asaas_customer_id text;
alter table public.contratos add column if not exists suspenso_auto boolean not null default false;
alter table public.pagamentos add column if not exists asaas_id text;
alter table public.pagamentos add column if not exists asaas_link text;
alter table public.pagamentos add column if not exists asaas_status text;
create unique index if not exists pagamentos_asaas_id on public.pagamentos (asaas_id) where asaas_id is not null;

-- Configuração (segredo) -------------------------------------------------------------------
create table if not exists public.asaas_config (
  id int primary key default 1 check (id = 1),
  ambiente text not null default 'sandbox' check (ambiente in ('sandbox', 'producao')),
  api_key text,
  webhook_token text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  dias_antes int not null default 20 check (dias_antes between 0 and 90),
  suspender_apos_dias int not null default 15 check (suspender_apos_dias between 0 and 120), -- 0 = nunca suspende
  ativo boolean not null default true
);
insert into public.asaas_config (id) values (1) on conflict (id) do nothing;
alter table public.asaas_config enable row level security;
revoke all on public.asaas_config from anon, authenticated;

-- Pedidos feitos ao Asaas (pg_net é assíncrono: a resposta é lida no minuto seguinte)
create table if not exists public.asaas_req (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('cliente', 'cobranca', 'baixa')),
  ref uuid not null,
  request_id bigint,
  em timestamptz not null default now(),
  processado boolean not null default false,
  ok boolean,
  erro text
);
create index if not exists asaas_req_pend on public.asaas_req (processado, em);
create index if not exists asaas_req_ref on public.asaas_req (ref, em desc);
alter table public.asaas_req enable row level security;
revoke all on public.asaas_req from anon, authenticated;

-- Eventos recebidos (idempotência: o Asaas pode reenviar o mesmo evento)
create table if not exists public.asaas_eventos (
  id text primary key,
  evento text not null,
  cobranca text,
  pagamento_id uuid,
  recebido_em timestamptz not null default now(),
  payload jsonb not null
);
alter table public.asaas_eventos enable row level security;
revoke all on public.asaas_eventos from anon, authenticated;

-- HTTP -------------------------------------------------------------------------------------
create or replace function public._asaas_post(p_path text, p_body jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare cfg record; req bigint;
begin
  select * into cfg from public.asaas_config where id = 1;
  if cfg is null or coalesce(cfg.api_key, '') = '' then return null; end if;
  select net.http_post(
    url := case when cfg.ambiente = 'producao' then 'https://api.asaas.com/v3' else 'https://api-sandbox.asaas.com/v3' end || p_path,
    headers := jsonb_build_object('Content-Type', 'application/json', 'access_token', cfg.api_key, 'User-Agent', 'WebCode-CRM'),
    body := p_body, timeout_milliseconds := 15000) into req;
  return req;
end $$;
revoke execute on function public._asaas_post(text, jsonb) from public, anon, authenticated;

create or replace function public._asaas_forma(bt text) returns text
language sql immutable set search_path = '' as $$
  select case bt when 'PIX' then 'Pix' when 'BOLETO' then 'Boleto' when 'CREDIT_CARD' then 'Cartão' when 'DEBIT_CARD' then 'Cartão de débito'
    when 'UNDEFINED' then null else bt end;
$$;

-- Rotina de cada minuto --------------------------------------------------------------------
create or replace function public._asaas_tick() returns void
language plpgsql security definer set search_path = public as $$
declare cfg record; r record; h record; j jsonb; req bigint; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into cfg from public.asaas_config where id = 1;
  if cfg is null or not cfg.ativo or coalesce(cfg.api_key, '') = '' then return; end if;

  -- 1. Respostas dos pedidos anteriores
  for r in select * from public.asaas_req where not processado order by id loop
    select * into h from net._http_response where id = r.request_id;
    if h.id is null then
      if r.em < now() - interval '10 minutes' then
        update public.asaas_req set processado = true, ok = false, erro = 'sem resposta do Asaas' where id = r.id;
      end if;
      continue;
    end if;
    begin j := h.content::jsonb; exception when others then j := null; end;
    if h.status_code between 200 and 299 and j is not null then
      if r.tipo = 'cliente' then
        update public.contratos set asaas_customer_id = j->>'id' where id = r.ref and asaas_customer_id is null;
      elsif r.tipo = 'cobranca' then
        update public.pagamentos set asaas_id = j->>'id', asaas_link = j->>'invoiceUrl', asaas_status = j->>'status'
        where id = r.ref and asaas_id is null;
      elsif r.tipo = 'baixa' then
        update public.pagamentos set asaas_status = coalesce(j->>'status', 'RECEIVED_IN_CASH') where id = r.ref;
      end if;
      update public.asaas_req set processado = true, ok = true where id = r.id;
    else
      update public.asaas_req set processado = true, ok = false,
        erro = coalesce(h.error_msg, 'HTTP ' || h.status_code || ': ' || coalesce(
          (select string_agg(e->>'description', '; ') from jsonb_array_elements(case when jsonb_typeof(j->'errors') = 'array' then j->'errors' else '[]'::jsonb end) e),
          left(coalesce(h.content, ''), 300)))
      where id = r.id;
    end if;
  end loop;

  -- 2. Clientes que ainda não existem no Asaas
  for r in select c.* from public.contratos c
      where c.status in ('ativo', 'suspenso') and c.asaas_customer_id is null
        and length(regexp_replace(coalesce(c.cpf_cnpj, ''), '\D', '', 'g')) in (11, 14)
        and not exists (select 1 from public.asaas_req q where q.ref = c.id and q.tipo = 'cliente'
                        and (not q.processado or q.em > now() - interval '6 hours')) loop
    req := public._asaas_post('/customers', jsonb_strip_nulls(jsonb_build_object(
      'name', r.cliente, 'cpfCnpj', regexp_replace(r.cpf_cnpj, '\D', '', 'g'), 'email', nullif(trim(coalesce(r.email, '')), ''),
      'mobilePhone', nullif(right(regexp_replace(coalesce(r.whatsapp, ''), '\D', '', 'g'), 11), ''),
      'externalReference', r.id::text, 'notificationDisabled', false)));
    insert into public.asaas_req (tipo, ref, request_id) values ('cliente', r.id, req);
  end loop;

  -- 3. Cobranças das parcelas que vencem nos próximos dias (e das vencidas sem cobrança)
  for r in select p.*, c.asaas_customer_id, c.cliente from public.pagamentos p join public.contratos c on c.id = p.contrato_id
      where c.status in ('ativo', 'suspenso') and c.asaas_customer_id is not null
        and p.pago_em is null and p.asaas_id is null and p.valor > 0
        and p.vencimento <= hoje + cfg.dias_antes
        and not exists (select 1 from public.asaas_req q where q.ref = p.id and q.tipo = 'cobranca'
                        and (not q.processado or q.em > now() - interval '6 hours'))
      order by p.vencimento limit 50 loop
    req := public._asaas_post('/payments', jsonb_build_object(
      'customer', r.asaas_customer_id, 'billingType', 'UNDEFINED', 'value', r.valor,
      'dueDate', to_char(greatest(r.vencimento, hoje), 'YYYY-MM-DD'),
      'description', 'WebCode · ' || r.cliente || ' · ' || case r.tipo when 'setup' then 'Implantação do site'
        when 'mensalidade' then 'Mensalidade ' || coalesce(r.parcela::text, '') else 'Cobrança avulsa' end,
      'externalReference', r.id::text));
    insert into public.asaas_req (tipo, ref, request_id) values ('cobranca', r.id, req);
  end loop;

  -- 4. Parcelas confirmadas à mão no CRM: dá baixa no Asaas para ele parar de cobrar
  for r in select p.* from public.pagamentos p
      where p.pago_em is not null and p.asaas_id is not null and coalesce(p.asaas_status, 'PENDING') in ('PENDING', 'OVERDUE')
        and not exists (select 1 from public.asaas_req q where q.ref = p.id and q.tipo = 'baixa'
                        and (not q.processado or q.em > now() - interval '6 hours')) loop
    req := public._asaas_post('/payments/' || r.asaas_id || '/receiveInCash', jsonb_build_object(
      'paymentDate', to_char(r.pago_em, 'YYYY-MM-DD'), 'value', r.valor, 'notifyCustomer', false));
    insert into public.asaas_req (tipo, ref, request_id) values ('baixa', r.id, req);
  end loop;
end $$;
revoke execute on function public._asaas_tick() from public, anon, authenticated;

-- Webhook (chamado por api/asaas.js com o token que o Asaas manda no cabeçalho) -------------
create or replace function public.asaas_webhook(p_token text, p_evento jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg record; ev text := p_evento->>'event'; pay jsonb := p_evento->'payment'; pg record; pid uuid; dt date; n int;
begin
  select * into cfg from public.asaas_config where id = 1;
  if cfg is null or p_token is null or p_token <> cfg.webhook_token then
    return jsonb_build_object('ok', false, 'erro', 'token inválido');
  end if;
  if coalesce(p_evento->>'id', '') = '' or ev is null then return jsonb_build_object('ok', true, 'ignorado', true); end if;
  insert into public.asaas_eventos (id, evento, cobranca, payload) values (p_evento->>'id', ev, pay->>'id', p_evento)
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', true, 'repetido', true); end if;
  if pay is null or ev not like 'PAYMENT_%' then return jsonb_build_object('ok', true); end if;

  select * into pg from public.pagamentos where asaas_id = pay->>'id';
  if pg.id is null and coalesce(pay->>'externalReference', '') ~ '^[0-9a-f-]{36}$' then
    select * into pg from public.pagamentos where id = (pay->>'externalReference')::uuid;
  end if;
  if pg.id is null then return jsonb_build_object('ok', true, 'sem_parcela', true); end if;
  pid := pg.id;
  update public.asaas_eventos set pagamento_id = pid where id = p_evento->>'id';

  update public.pagamentos set asaas_id = coalesce(asaas_id, pay->>'id'), asaas_link = coalesce(pay->>'invoiceUrl', asaas_link),
    asaas_status = coalesce(pay->>'status', asaas_status)
  where id = pid;

  if ev in ('PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED') and pg.pago_em is null then
    dt := coalesce((pay->>'clientPaymentDate')::date, (pay->>'paymentDate')::date, (pay->>'confirmedDate')::date,
                   (now() at time zone 'America/Sao_Paulo')::date);
    update public.pagamentos set pago_em = dt, forma = coalesce(public._asaas_forma(pay->>'billingType'), forma),
      confirmado_por = null, confirmado_em = now()
    where id = pid;
    insert into public.contrato_eventos (contrato_id, tipo, detalhe, por)
    values (pg.contrato_id, 'pagamento', case pg.tipo when 'setup' then 'setup' else pg.tipo || coalesce(' ' || pg.parcela, '') end
      || ' · R$ ' || pg.valor || ' em ' || to_char(dt, 'DD/MM/YYYY') || ' · confirmado pelo Asaas'
      || coalesce(' (' || public._asaas_forma(pay->>'billingType') || ')', ''), null);
    update public.contratos set atualizado_em = now() where id = pg.contrato_id; -- sincroniza o painel
  elsif ev in ('PAYMENT_REFUNDED', 'PAYMENT_RECEIVED_IN_CASH_UNDONE', 'PAYMENT_CHARGEBACK_REQUESTED') and pg.pago_em is not null then
    update public.pagamentos set pago_em = null, confirmado_por = null, confirmado_em = null where id = pid;
    insert into public.contrato_eventos (contrato_id, tipo, detalhe, por)
    values (pg.contrato_id, 'pagamento desfeito', ev || ' no Asaas', null);
    update public.contratos set atualizado_em = now() where id = pg.contrato_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.asaas_webhook(text, jsonb) from public;
grant execute on function public.asaas_webhook(text, jsonb) to anon, authenticated;

-- Inadimplência: suspende e libera o acesso ao painel sozinho -------------------------------
create or replace function public._contrato_reavaliar(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c record; cfg record; atraso int;
begin
  select * into cfg from public.asaas_config where id = 1;
  select * into c from public.contratos where id = cid;
  if c is null or cfg is null or cfg.suspender_apos_dias = 0 then return; end if;
  select coalesce((now() at time zone 'America/Sao_Paulo')::date - min(vencimento), 0) into atraso
  from public.pagamentos where contrato_id = cid and pago_em is null and vencimento < (now() at time zone 'America/Sao_Paulo')::date;
  if c.status = 'ativo' and atraso > cfg.suspender_apos_dias then
    update public.contratos set status = 'suspenso', suspenso_auto = true where id = cid;
    insert into public.contrato_eventos (contrato_id, tipo, detalhe, por)
    values (cid, 'suspenso automaticamente', 'parcela vencida há ' || atraso || ' dias (o site continua no ar)', null);
  elsif c.status = 'suspenso' and c.suspenso_auto and atraso = 0 then
    update public.contratos set status = 'ativo', suspenso_auto = false where id = cid;
    insert into public.contrato_eventos (contrato_id, tipo, detalhe, por)
    values (cid, 'acesso liberado automaticamente', 'nenhuma parcela vencida em aberto', null);
  end if;
end $$;
revoke execute on function public._contrato_reavaliar(uuid) from public, anon, authenticated;

create or replace function public._contratos_inadimplencia() returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.contratos where status = 'ativo' or (status = 'suspenso' and suspenso_auto) loop
    perform public._contrato_reavaliar(r.id);
  end loop;
end $$;
revoke execute on function public._contratos_inadimplencia() from public, anon, authenticated;

-- Pagamento confirmado (pelo Asaas ou à mão) libera na hora quem foi suspenso automaticamente.
create or replace function public._pagamentos_reavaliar_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pago_em is not null and old.pago_em is null then perform public._contrato_reavaliar(new.contrato_id); end if;
  return new;
end $$;
drop trigger if exists pagamentos_reavaliar on public.pagamentos;
create trigger pagamentos_reavaliar after update of pago_em on public.pagamentos
  for each row execute function public._pagamentos_reavaliar_trg();

-- Suspensão ou liberação manual no CRM tira a marca de "automático".
create or replace function public._contratos_suspenso_manual() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status and new.suspenso_auto is not distinct from old.suspenso_auto then
    new.suspenso_auto := false;
  end if;
  return new;
end $$;
drop trigger if exists contratos_suspenso_manual on public.contratos;
create trigger contratos_suspenso_manual before update of status on public.contratos
  for each row execute function public._contratos_suspenso_manual();

-- Ações do CRM -----------------------------------------------------------------------------
create or replace function public.asaas_configurar(p_ambiente text default null, p_api_key text default null,
  p_dias_antes int default null, p_suspender_apos_dias int default null, p_ativo boolean default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if p_ambiente is not null and p_ambiente not in ('sandbox', 'producao') then raise exception 'ambiente inválido'; end if;
  if nullif(trim(coalesce(p_api_key, '')), '') is not null and trim(p_api_key) !~ '^\$?aact_' then
    raise exception 'isso não parece uma chave do Asaas (começa com $aact_)';
  end if;
  update public.asaas_config set
    ambiente = coalesce(p_ambiente, case when trim(coalesce(p_api_key, '')) like '%aact_prod_%' then 'producao'
                                         when trim(coalesce(p_api_key, '')) like '%aact_hmlg_%' then 'sandbox' else ambiente end),
    api_key = coalesce(nullif(trim(coalesce(p_api_key, '')), ''), api_key),
    dias_antes = coalesce(p_dias_antes, dias_antes),
    suspender_apos_dias = coalesce(p_suspender_apos_dias, suspender_apos_dias),
    ativo = coalesce(p_ativo, ativo)
  where id = 1;
end $$;

create or replace function public.asaas_info()
returns table (ambiente text, tem_chave boolean, chave_fim text, webhook_token text, dias_antes int, suspender_apos_dias int,
  ativo boolean, ultimo_evento timestamptz, erros jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  return query select c.ambiente, coalesce(c.api_key, '') <> '', right(coalesce(c.api_key, ''), 4), c.webhook_token,
    c.dias_antes, c.suspender_apos_dias, c.ativo,
    (select max(e.recebido_em) from public.asaas_eventos e),
    (select coalesce(jsonb_agg(jsonb_build_object('tipo', q.tipo, 'ref', q.ref, 'em', q.em, 'erro', q.erro) order by q.id desc), '[]')
       from (select * from public.asaas_req where ok = false and em > now() - interval '3 days' order by id desc limit 10) q)
  from public.asaas_config c where c.id = 1;
end $$;

-- Gera agora as cobranças de um contrato (sem esperar o minuto da rotina).
create or replace function public.asaas_sincronizar_agora() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  perform public._asaas_tick();
end $$;

revoke execute on function public.asaas_configurar(text, text, int, int, boolean), public.asaas_info(), public.asaas_sincronizar_agora() from public, anon;
grant execute on function public.asaas_configurar(text, text, int, int, boolean), public.asaas_info(), public.asaas_sincronizar_agora() to authenticated;

select cron.schedule('asaas-tick', '* * * * *', 'select public._asaas_tick()');
select cron.schedule('contratos-inadimplencia', '15 12 * * *', 'select public._contratos_inadimplencia()');
