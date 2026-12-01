-- Compra de créditos de revisão pelo Asaas. Depende de revisoes.sql e asaas.sql (usa _asaas_post e asaas_eventos).
-- 1. O painel chama credito_compra_criar (pg_net, chave de revisoes_sync_chave) com {id, slug, nome, pacote, qtd, valor}.
-- 2. Aqui: acha o cliente do Asaas pelo contrato (cliente_slug) e cria a cobrança (UNDEFINED: Pix, boleto ou cartão),
--    com externalReference 'credito:<id>'. Sem cadastro no Asaas = erro 'sem_cadastro' (o painel oferece o WhatsApp).
-- 3. A rotina _creditos_compras_tick (a cada 10 s, só quando há compra pendente) lê a resposta e manda o link ao painel.
-- 4. O asaas_webhook grava o evento em asaas_eventos; o gatilho abaixo vê 'credito:<id>' pago e concede os créditos
--    (o painel credita uma vez só por compra_id).

create table if not exists public.creditos_compras (
  id uuid primary key,
  cliente_slug text not null,
  cliente_nome text,
  pacote text,
  qtd int not null,
  valor numeric(10, 2) not null,
  status text not null default 'gerando' check (status in ('gerando', 'aguardando', 'pago', 'erro', 'cancelado')),
  link text,
  asaas_id text,
  request_id bigint,
  erro text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  pago_em timestamptz
);
create index if not exists creditos_compras_status on public.creditos_compras (status, criado_em desc);
alter table public.creditos_compras enable row level security;
create policy "creditos_compras: equipe lê" on public.creditos_compras for select to authenticated using ((select public.is_equipe()));
revoke all on public.creditos_compras from anon;
grant select on public.creditos_compras to authenticated;
do $$ begin
  begin alter publication supabase_realtime add table public.creditos_compras; exception when duplicate_object then null; end;
end $$;

create or replace function public._credito_compra_avisar(cp public.creditos_compras) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._revisoes_enviar(jsonb_build_object('tipo', 'compra', 'id', cp.id, 'status', cp.status, 'link', cp.link, 'erro', cp.erro));
end $$;
revoke execute on function public._credito_compra_avisar(public.creditos_compras) from public, anon, authenticated;

create or replace function public.credito_compra_criar(p_chave text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  cp public.creditos_compras;
  cust text;
  req bigint;
begin
  select hash into h from public.revisoes_sync_chave where id = 1;
  if h is null or p_chave is null or encode(extensions.digest(p_chave, 'sha256'), 'hex') <> h then
    return jsonb_build_object('ok', false, 'erro', 'chave inválida');
  end if;
  insert into public.creditos_compras (id, cliente_slug, cliente_nome, pacote, qtd, valor)
  values ((p_dados->>'id')::uuid, lower(trim(p_dados->>'slug')), p_dados->>'nome', p_dados->>'pacote',
          (p_dados->>'qtd')::int, (p_dados->>'valor')::numeric)
  on conflict (id) do nothing
  returning * into cp;
  if cp.id is null then return jsonb_build_object('ok', true, 'repetido', true); end if;

  select asaas_customer_id into cust from public.contratos
  where cliente_slug = cp.cliente_slug and asaas_customer_id is not null and status <> 'encerrado'
  order by (status = 'ativo') desc, criado_em desc limit 1;
  if cust is null then
    update public.creditos_compras set status = 'erro', erro = 'sem_cadastro', atualizado_em = now() where id = cp.id returning * into cp;
    perform public._credito_compra_avisar(cp);
    return jsonb_build_object('ok', true, 'erro', 'sem_cadastro');
  end if;

  req := public._asaas_post('/payments', jsonb_build_object(
    'customer', cust, 'billingType', 'UNDEFINED', 'value', cp.valor,
    'dueDate', to_char((now() at time zone 'America/Sao_Paulo')::date + 3, 'YYYY-MM-DD'),
    'description', 'WebCode · ' || coalesce(cp.cliente_nome, cp.cliente_slug) || ' · ' || cp.qtd || ' crédito' ||
      case when cp.qtd = 1 then '' else 's' end || ' de revisão',
    'externalReference', 'credito:' || cp.id::text));
  if req is null then
    update public.creditos_compras set status = 'erro', erro = 'asaas_desligado', atualizado_em = now() where id = cp.id returning * into cp;
    perform public._credito_compra_avisar(cp);
    return jsonb_build_object('ok', true, 'erro', 'asaas_desligado');
  end if;
  update public.creditos_compras set request_id = req where id = cp.id;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.credito_compra_criar(text, jsonb) from public;
grant execute on function public.credito_compra_criar(text, jsonb) to anon, authenticated;

create or replace function public._creditos_compras_tick() returns void
language plpgsql security definer set search_path = public as $$
declare cp public.creditos_compras; hr record; j jsonb;
begin
  for cp in select * from public.creditos_compras where status = 'gerando' and request_id is not null order by criado_em loop
    select * into hr from net._http_response where id = cp.request_id;
    if hr.id is null then
      if cp.criado_em < now() - interval '2 minutes' then
        update public.creditos_compras set status = 'erro', erro = 'sem resposta do Asaas', atualizado_em = now() where id = cp.id returning * into cp;
        perform public._credito_compra_avisar(cp);
      end if;
      continue;
    end if;
    begin j := hr.content::jsonb; exception when others then j := null; end;
    if hr.status_code between 200 and 299 and j ? 'invoiceUrl' then
      update public.creditos_compras set status = 'aguardando', asaas_id = j->>'id', link = j->>'invoiceUrl', atualizado_em = now()
      where id = cp.id returning * into cp;
    else
      update public.creditos_compras set status = 'erro', atualizado_em = now(),
        erro = coalesce(hr.error_msg, 'HTTP ' || hr.status_code || ': ' || left(coalesce(hr.content, ''), 300))
      where id = cp.id returning * into cp;
    end if;
    perform public._credito_compra_avisar(cp);
  end loop;
end $$;
revoke execute on function public._creditos_compras_tick() from public, anon, authenticated;
select cron.schedule('creditos-compras-tick', '10 seconds',
  $$select public._creditos_compras_tick() where exists (select 1 from public.creditos_compras where status = 'gerando')$$);

-- Pagamento confirmado no Asaas -> concede os créditos (o painel ignora repetição pelo compra_id).
create or replace function public._creditos_asaas_evento() returns trigger
language plpgsql security definer set search_path = public as $$
declare ref text := new.payload->'payment'->>'externalReference'; cp public.creditos_compras;
begin
  if ref is null or ref !~ '^credito:[0-9a-f-]{36}$' then return new; end if;
  if new.evento in ('PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED') then
    update public.creditos_compras set status = 'pago', pago_em = now(), atualizado_em = now(),
      asaas_id = coalesce(asaas_id, new.cobranca)
    where id = substr(ref, 9)::uuid and status <> 'pago'
    returning * into cp;
    if cp.id is not null then
      perform public._revisoes_enviar(jsonb_build_object('tipo', 'conceder', 'slug', cp.cliente_slug, 'qtd', cp.qtd,
        'motivo', 'compra', 'obs', 'Asaas · pacote de ' || cp.qtd || ' (R$ ' || cp.valor || ')', 'autor', 'Asaas', 'compra_id', cp.id));
    end if;
  elsif new.evento in ('PAYMENT_DELETED', 'PAYMENT_OVERDUE') then
    update public.creditos_compras set status = 'cancelado', atualizado_em = now()
    where id = substr(ref, 9)::uuid and status in ('gerando', 'aguardando')
    returning * into cp;
    if cp.id is not null then perform public._credito_compra_avisar(cp); end if;
  end if;
  return new;
end $$;
create or replace trigger creditos_asaas_evento after insert on public.asaas_eventos
  for each row execute function public._creditos_asaas_evento();
