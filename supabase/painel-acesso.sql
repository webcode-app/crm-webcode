-- Acesso ao painel do cliente criado na reunião: contrato em rascunho, cadastro do cliente e cobrança da implantação.
-- Fluxo: a equipe cria o acesso na ficha do lead (api/painel-acesso.js) -> contrato em RASCUNHO (não sincroniza com o painel
-- e não cobra) -> o cliente entra no painel, troca a senha e preenche o cadastro (CPF/CNPJ) -> painel_cadastro_receber ativa o
-- contrato e cria a parcela da implantação -> _asaas_tick cria o cliente e a cobrança no Asaas -> o link aparece no painel.
-- Pagamento confirmado pelo webhook libera o site (asaas_site_a_liberar). Tudo aditivo.
--
-- Depois de aplicar, gravar o hash do token do admin (o mesmo PREVIA_ADMIN_TOKEN do Vercel; aqui entra só o hash SHA-256):
--   insert into public.painel_config (id, token_hash) values (1, '<sha256 em hex>') on conflict (id) do update set token_hash = excluded.token_hash;

alter table public.contratos add column if not exists rascunho boolean not null default false;

create table if not exists public.painel_config (
  id int primary key default 1 check (id = 1),
  token_hash text not null
);
alter table public.painel_config enable row level security;
revoke all on public.painel_config from anon, authenticated;

-- CPF/CNPJ: confere tamanho, repetidos e os dois dígitos verificadores ---------------------------------
create or replace function public._doc_valido(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); n int; s int; i int; r int; dv int;
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2]; w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
begin
  n := length(d);
  if n not in (11, 14) then return false; end if;
  if d ~ '^(\d)\1+$' then return false; end if;
  if n = 11 then
    s := 0; for i in 1..9 loop s := s + substr(d, i, 1)::int * (11 - i); end loop;
    r := (s * 10) % 11; if r = 10 then r := 0; end if;
    if r <> substr(d, 10, 1)::int then return false; end if;
    s := 0; for i in 1..10 loop s := s + substr(d, i, 1)::int * (12 - i); end loop;
    r := (s * 10) % 11; if r = 10 then r := 0; end if;
    return r = substr(d, 11, 1)::int;
  end if;
  s := 0; for i in 1..12 loop s := s + substr(d, i, 1)::int * w1[i]; end loop;
  r := s % 11; dv := case when r < 2 then 0 else 11 - r end;
  if dv <> substr(d, 13, 1)::int then return false; end if;
  s := 0; for i in 1..13 loop s := s + substr(d, i, 1)::int * w2[i]; end loop;
  r := s % 11; dv := case when r < 2 then 0 else 11 - r end;
  return dv = substr(d, 14, 1)::int;
end $$;

-- Rascunho não sincroniza com o painel, não vira cliente no Asaas e não é cobrado ----------------------
do $$
declare d text; novo text;
begin
  d := pg_get_functiondef('public._contrato_sync(uuid)'::regprocedure);
  if d not like '%rascunho%' then
    novo := replace(d, 'select * into r from public.contratos_resumo where id = cid;',
      E'select * into r from public.contratos_resumo where id = cid;
  if exists (select 1 from public.contratos where id = cid and rascunho) then return; end if;');
    if novo = d then raise exception '_contrato_sync mudou: ajustar o patch'; end if;
    execute novo;
  end if;

  d := pg_get_functiondef('public._asaas_tick()'::regprocedure);
  if d not like '%c.rascunho%' then
    novo := replace(d, 'where c.status in (''ativo'', ''suspenso'')', 'where not c.rascunho and c.status in (''ativo'', ''suspenso'')');
    if novo = d then raise exception '_asaas_tick mudou: ajustar o patch'; end if;
    execute novo;
  end if;

  -- A parcela da implantação aguardando pagamento nunca suspende o painel (só mensalidade vencida suspende).
  d := pg_get_functiondef('public._contrato_reavaliar(uuid)'::regprocedure);
  if d not like '%tipo <> ''setup''%' then
    novo := replace(d, 'from public.pagamentos where contrato_id = cid and pago_em is null and vencimento <',
      'from public.pagamentos where contrato_id = cid and tipo <> ''setup'' and pago_em is null and vencimento <');
    if novo = d then raise exception '_contrato_reavaliar mudou: ajustar o patch'; end if;
    execute novo;
  end if;
end $$;

-- Equipe: cria (ou reaproveita) o contrato em rascunho do lead. O slug vem do vínculo acesso_lead_slug, nunca do pedido.
create or replace function public.painel_contrato_rascunho(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_lid text := nullif(trim(p->>'lead_id'), ''); v_slug text; v_lead record; v_cid uuid; v_em text := lower(trim(coalesce(p->>'email', '')));
  v_setup numeric := coalesce((p->>'setup')::numeric, 0); v_mens numeric := coalesce((p->>'mensalidade')::numeric, 0);
  v_meses int := coalesce((p->>'meses')::int, 6); v_dia int := coalesce((p->>'dia_vencimento')::int, 10);
  v_plano text := nullif(left(trim(coalesce(p->>'plano', '')), 80), '');
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if v_lid is null then raise exception 'lead obrigatório'; end if;
  select a.slug into v_slug from public.acesso_lead_slug a where a.lead_id = v_lid;
  if v_slug is null then raise exception 'este lead não tem site vinculado'; end if;
  if v_em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'e-mail inválido'; end if;
  if v_setup < 0 or v_setup > 100000 or v_mens < 0 or v_mens > 100000 then raise exception 'valores inválidos'; end if;
  if v_meses < 1 or v_meses > 60 or v_dia < 1 or v_dia > 31 then raise exception 'prazo inválido'; end if;
  select * into v_lead from public.leads where id = v_lid;
  if v_lead.id is null then raise exception 'lead não encontrado'; end if;

  select id into v_cid from public.contratos where cliente_slug = v_slug order by criado_em desc limit 1;
  if v_cid is not null then
    -- Já existe: só atualiza valores enquanto for rascunho. Contrato ativo não é alterado aqui.
    update public.contratos set plano = coalesce(v_plano, plano), setup = v_setup, mensalidade = v_mens, meses = v_meses,
      dia_vencimento = v_dia, email = v_em
    where id = v_cid and rascunho;
    return v_cid;
  end if;
  insert into public.contratos (lead_id, cliente, whatsapp, email, cliente_slug, plano, setup, mensalidade, meses, dia_vencimento, rascunho)
  values (v_lid, coalesce(v_lead.data->>'name', v_slug), nullif(regexp_replace(coalesce(v_lead.data->>'whatsapp', ''), '\D', '', 'g'), ''),
    v_em, v_slug, v_plano, v_setup, v_mens, v_meses, v_dia, true)
  returning id into v_cid;
  insert into public.contrato_eventos (contrato_id, tipo, detalhe) values (v_cid, 'rascunho', 'acesso ao painel criado na reunião');
  update public.leads set data = data || jsonb_build_object('contratoId', v_cid), updated_at = now() where id = v_lid;
  return v_cid;
end $$;
revoke execute on function public.painel_contrato_rascunho(jsonb) from public, anon;
grant execute on function public.painel_contrato_rascunho(jsonb) to authenticated;

-- Token do admin (hash guardado em painel_config) -------------------------------------------------------
create or replace function public._painel_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(p_token, '') <> '' and exists (
    select 1 from public.painel_config where id = 1 and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex'));
$$;
revoke execute on function public._painel_token_ok(text) from public, anon, authenticated;

-- Site: o cliente enviou o cadastro. Ativa o rascunho, cria a implantação e deixa o Asaas cobrar. -----------
create or replace function public.painel_cadastro_receber(p_token text, p_slug text, p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; v_slug text := lower(trim(coalesce(p_slug, ''))); v_doc text := regexp_replace(coalesce(p_dados->>'documento', ''), '\D', '', 'g');
  v_tipo text := lower(coalesce(p_dados->>'tipo', '')); v_nome text := trim(coalesce(p_dados->>'nome', '')); v_empresa text := trim(coalesce(p_dados->>'empresa', ''));
  v_zap text := regexp_replace(coalesce(p_dados->>'whatsapp', ''), '\D', '', 'g'); v_em text := lower(trim(coalesce(p_dados->>'email', '')));
  v_ini date := current_date; v_prim date; v_n int; v_dia int; v_i int;
begin
  if not public._painel_token_ok(p_token) then return jsonb_build_object('ok', false, 'erro', 'token inválido'); end if;
  select * into c from public.contratos where cliente_slug = v_slug order by criado_em desc limit 1;
  if c.id is null then return jsonb_build_object('ok', false, 'erro', 'sem_contrato'); end if;
  if length(v_nome) < 2 or length(v_nome) > 120 then return jsonb_build_object('ok', false, 'erro', 'nome inválido'); end if;
  if length(v_empresa) < 2 or length(v_empresa) > 120 then return jsonb_build_object('ok', false, 'erro', 'empresa inválida'); end if;
  if length(v_zap) < 10 or length(v_zap) > 13 then return jsonb_build_object('ok', false, 'erro', 'whatsapp inválido'); end if;
  if v_em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_em) > 200 then return jsonb_build_object('ok', false, 'erro', 'e-mail inválido'); end if;
  if v_tipo not in ('cpf', 'cnpj') or (v_tipo = 'cpf' and length(v_doc) <> 11) or (v_tipo = 'cnpj' and length(v_doc) <> 14) or not public._doc_valido(v_doc) then
    return jsonb_build_object('ok', false, 'erro', 'documento inválido');
  end if;
  if c.asaas_customer_id is not null and regexp_replace(coalesce(c.cpf_cnpj, ''), '\D', '', 'g') <> v_doc then
    return jsonb_build_object('ok', false, 'erro', 'documento já enviado ao Asaas; fale com a WebCode para alterar');
  end if;

  update public.contratos set cliente = v_empresa, responsavel = v_nome, whatsapp = v_zap, email = v_em, cpf_cnpj = v_doc,
    rascunho = false, inicio = case when c.rascunho then v_ini else inicio end where id = c.id;

  if c.rascunho then
    v_n := c.meses; v_dia := c.dia_vencimento; v_prim := (v_ini + interval '1 month')::date;
    -- Implantação vence em 3 dias (não suspende o painel nem vira atraso na hora).
    if c.setup > 0 then
      insert into public.pagamentos (contrato_id, tipo, vencimento, valor) values (c.id, 'setup', v_ini + 3, c.setup);
    end if;
    if c.mensalidade > 0 then
      for v_i in 0 .. v_n - 1 loop
        insert into public.pagamentos (contrato_id, tipo, parcela, vencimento, valor) values (c.id, 'mensalidade', v_i + 1, public._venc(v_prim, v_i, v_dia), c.mensalidade);
      end loop;
    end if;
    insert into public.contrato_eventos (contrato_id, tipo, detalhe) values (c.id, 'ativado', 'cadastro enviado pelo cliente no painel (' || v_tipo || ')');
    update public.contratos set atualizado_em = now() where id = c.id; -- sincroniza o painel já com as parcelas
  elsif c.asaas_customer_id is null then
    -- Reenvio depois de recusa do Asaas: libera nova tentativa já.
    delete from public.asaas_req where processado and not coalesce(ok, false)
      and (ref = c.id or ref in (select id from public.pagamentos where contrato_id = c.id));
  end if;
  perform public._asaas_tick();
  return jsonb_build_object('ok', true, 'contrato_id', c.id);
end $$;
revoke execute on function public.painel_cadastro_receber(text, text, jsonb) from public;
grant execute on function public.painel_cadastro_receber(text, text, jsonb) to anon, authenticated;

-- Site: situação da implantação (e link do Asaas quando já existe). Consultar adianta o Asaas (_asaas_tick). ---
create or replace function public.painel_cadastro_status(p_token text, p_slug text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; pg record; v_erro text; v_slug text := lower(trim(coalesce(p_slug, '')));
begin
  if not public._painel_token_ok(p_token) then return jsonb_build_object('ok', false, 'erro', 'token inválido'); end if;
  select * into c from public.contratos where cliente_slug = v_slug order by criado_em desc limit 1;
  if c.id is null then return jsonb_build_object('ok', true, 'estado', 'sem_contrato'); end if;
  if c.rascunho then return jsonb_build_object('ok', true, 'estado', 'rascunho'); end if;
  select * into pg from public.pagamentos where contrato_id = c.id and tipo = 'setup' order by vencimento limit 1;
  if pg.id is null then return jsonb_build_object('ok', true, 'estado', 'sem_cobranca'); end if;
  if pg.pago_em is not null then return jsonb_build_object('ok', true, 'estado', 'pago'); end if;
  if pg.asaas_link is null then
    perform public._asaas_tick();
    select * into pg from public.pagamentos where id = pg.id;
    select q.erro into v_erro from public.asaas_req q
      where q.processado and not coalesce(q.ok, false) and (q.ref = c.id or q.ref = pg.id) order by q.id desc limit 1;
  end if;
  return jsonb_build_object('ok', true, 'estado', 'aguardando_pagamento', 'valor', pg.valor, 'vencimento', pg.vencimento,
    'link', pg.asaas_link, 'erro', case when pg.asaas_link is null then v_erro end);
end $$;
revoke execute on function public.painel_cadastro_status(text, text) from public;
grant execute on function public.painel_cadastro_status(text, text) to anon, authenticated;
