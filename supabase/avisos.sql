-- Avisos automáticos de mensalidade e de renovação (depende de contratos.sql).
-- Todo dia às 9h05 (Brasília) a rotina olha os contratos ativos e cria os avisos do dia:
--   mensalidade: 3 dias antes, no dia, e 1, 5 e 10 dias depois do vencimento (atrasada)
--   renovação:   aviso_dias antes do fim do contrato (padrão 15) e 7 dias antes
-- Cada aviso sai por e-mail (Brevo ou Resend, se a chave estiver em avisos_config) e entra
-- na fila de WhatsApp do CRM, com o link de mensagem pronta. Um aviso nunca se repete:
-- a coluna "chave" é única (tipo + parcela/contrato + marco + canal).
-- Tudo aqui é aditivo: não altera tabelas nem funções que já existem.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Configuração (segredo: ninguém lê pelo navegador) ----------------------------------------
create table if not exists public.avisos_config (
  id int primary key default 1 check (id = 1),
  provedor text check (provedor in ('brevo', 'resend')),
  api_key text,
  remetente_email text,
  remetente_nome text not null default 'WebCode',
  responder_para text,
  whatsapp_webcode text not null default '5569992178522',
  ativo boolean not null default true
);
insert into public.avisos_config (id) values (1) on conflict (id) do nothing;
alter table public.avisos_config enable row level security;
revoke all on public.avisos_config from anon, authenticated;

-- Avisos gerados ---------------------------------------------------------------------------
create table if not exists public.avisos (
  id uuid primary key default gen_random_uuid(),
  chave text not null unique,
  contrato_id uuid not null references public.contratos on delete cascade,
  pagamento_id uuid references public.pagamentos on delete cascade,
  tipo text not null check (tipo in ('mensalidade_vencendo', 'mensalidade_hoje', 'mensalidade_atrasada', 'renovacao')),
  marco text not null,
  canal text not null check (canal in ('email', 'whatsapp')),
  destino text,
  assunto text,
  texto text not null,
  status text not null default 'pendente' check (status in ('pendente', 'enviado', 'erro', 'sem_provedor', 'ignorado')),
  request_id bigint,
  erro text,
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  enviado_por uuid
);
create index if not exists avisos_contrato on public.avisos (contrato_id, criado_em desc);
create index if not exists avisos_fila on public.avisos (canal, status, criado_em desc);
alter table public.avisos enable row level security;
drop policy if exists "equipe le avisos" on public.avisos;
create policy "equipe le avisos" on public.avisos for select to authenticated using ((select public.is_equipe()));
grant select on public.avisos to authenticated;
do $$ begin
  begin alter publication supabase_realtime add table public.avisos; exception when duplicate_object then null; end;
end $$;

-- Helpers ----------------------------------------------------------------------------------
create or replace function public._brl(v numeric) returns text
language sql immutable set search_path = '' as $$
  select 'R$ ' || replace(replace(replace(to_char(coalesce(v, 0), 'FM999G999G990D00'), ',', '#'), '.', ','), '#', '.');
$$;

create or replace function public._wa_link(num text, texto text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(num, ''), '\D', '', 'g'); b bytea; i int; c int; out text := '';
begin
  if d = '' then return null; end if;
  if length(d) <= 11 then d := '55' || d; end if;
  b := convert_to(texto, 'UTF8');
  for i in 0 .. length(b) - 1 loop
    c := get_byte(b, i);
    if (c between 48 and 57) or (c between 65 and 90) or (c between 97 and 122) or c in (45, 46, 95, 126) then
      out := out || chr(c);
    else
      out := out || '%' || upper(lpad(to_hex(c), 2, '0'));
    end if;
  end loop;
  return 'https://api.whatsapp.com/send/?phone=' || d || '&text=' || out;
end $$;

create or replace function public._html_esc(t text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\n', '<br>');
$$;

-- Envia um aviso de e-mail pelo provedor configurado (pg_net; a resposta fica em net._http_response).
create or replace function public._aviso_enviar_email(aid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a record; cfg record; req bigint; corpo text;
begin
  select * into a from public.avisos where id = aid;
  select * into cfg from public.avisos_config where id = 1;
  if a is null or a.canal <> 'email' or a.status not in ('pendente', 'sem_provedor', 'erro') then return; end if;
  if cfg is null or not cfg.ativo or cfg.provedor is null or coalesce(cfg.api_key, '') = '' or coalesce(cfg.remetente_email, '') = '' then
    update public.avisos set status = 'sem_provedor' where id = aid; return;
  end if;
  corpo := '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">' || public._html_esc(a.texto) || '</div>';
  if cfg.provedor = 'brevo' then
    select net.http_post(url := 'https://api.brevo.com/v3/smtp/email',
      headers := jsonb_build_object('Content-Type', 'application/json', 'accept', 'application/json', 'api-key', cfg.api_key),
      body := jsonb_strip_nulls(jsonb_build_object(
        'sender', jsonb_build_object('email', cfg.remetente_email, 'name', cfg.remetente_nome),
        'to', jsonb_build_array(jsonb_build_object('email', a.destino)),
        'replyTo', case when cfg.responder_para is not null then jsonb_build_object('email', cfg.responder_para) end,
        'subject', a.assunto, 'htmlContent', corpo, 'textContent', a.texto))) into req;
  else
    select net.http_post(url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || cfg.api_key),
      body := jsonb_strip_nulls(jsonb_build_object(
        'from', cfg.remetente_nome || ' <' || cfg.remetente_email || '>',
        'to', jsonb_build_array(a.destino), 'reply_to', cfg.responder_para,
        'subject', a.assunto, 'html', corpo, 'text', a.texto))) into req;
  end if;
  update public.avisos set status = 'enviado', request_id = req, enviado_em = now(), erro = null where id = aid;
end $$;
revoke execute on function public._aviso_enviar_email(uuid) from public, anon, authenticated;

-- Cria um aviso (e-mail e/ou WhatsApp) se ainda não existir.
create or replace function public._aviso_criar(c public.contratos_resumo, pid uuid, p_tipo text, p_marco text, p_assunto text, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
declare aid uuid; k int := 0; m int; base text := p_tipo || ':' || coalesce(pid::text, c.id::text) || ':' || p_marco;
begin
  if coalesce(trim(c.email), '') ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    insert into public.avisos (chave, contrato_id, pagamento_id, tipo, marco, canal, destino, assunto, texto)
    values (base || ':email', c.id, pid, p_tipo, p_marco, 'email', trim(c.email), p_assunto, p_texto)
    on conflict (chave) do nothing returning id into aid;
    if aid is not null then k := 1; perform public._aviso_enviar_email(aid); end if;
  end if;
  if coalesce(regexp_replace(c.whatsapp, '\D', '', 'g'), '') <> '' then
    insert into public.avisos (chave, contrato_id, pagamento_id, tipo, marco, canal, destino, texto)
    -- no WhatsApp a mensagem já sai do número da WebCode: tira o parágrafo final com o link de contato
    values (base || ':whatsapp', c.id, pid, p_tipo, p_marco, 'whatsapp', regexp_replace(c.whatsapp, '\D', '', 'g'),
      regexp_replace(p_texto, '\n\n[^\n]*https://api\.whatsapp\.com/\S*$', ''))
    on conflict (chave) do nothing;
    get diagnostics m = row_count; k := k + m;
  end if;
  if k > 0 then
    insert into public.contrato_eventos (contrato_id, tipo, detalhe, por)
    values (c.id, 'aviso', case p_tipo when 'mensalidade_vencendo' then 'Mensalidade vence em 3 dias'
      when 'mensalidade_hoje' then 'Mensalidade vence hoje' when 'mensalidade_atrasada' then 'Mensalidade atrasada (' || p_marco || ')'
      else 'Renovação (' || split_part(p_marco, ':', 2) || ')' end, null);
  end if;
end $$;
revoke execute on function public._aviso_criar(public.contratos_resumo, uuid, text, text, text, text) from public, anon, authenticated;

-- Rotina diária ----------------------------------------------------------------------------
-- p_hoje permite testar como se fosse outro dia.
create or replace function public._avisos_diarios(p_hoje date default null) returns int
language plpgsql security definer set search_path = public as $$
declare hoje date := coalesce(p_hoje, (now() at time zone 'America/Sao_Paulo')::date);
  cfg record; c public.contratos_resumo; p record; n int := 0; nome text; d int; marco text; tipo text; assunto text; texto text; antes int;
  contato text;
begin
  select * into cfg from public.avisos_config where id = 1;
  if cfg is not null and not cfg.ativo then return 0; end if;
  contato := 'Qualquer dúvida, é só chamar a WebCode no WhatsApp: '
    || public._wa_link(coalesce(cfg.whatsapp_webcode, '5569992178522'), 'Oi! Sou cliente da WebCode e tenho uma dúvida sobre o meu contrato.');
  for c in select * from public.contratos_resumo r where r.status in ('ativo', 'suspenso') loop
    nome := coalesce(nullif(split_part(trim(coalesce(c.responsavel, '')), ' ', 1), ''), c.cliente);

    -- Mensalidades e setup em aberto
    for p in select * from public.pagamentos pg where pg.contrato_id = c.id and pg.pago_em is null
        and pg.vencimento between hoje - 10 and hoje + 3 order by pg.vencimento loop
      d := p.vencimento - hoje;
      tipo := null;
      if d = 3 then tipo := 'mensalidade_vencendo'; marco := 'D-3';
      elsif d = 0 then tipo := 'mensalidade_hoje'; marco := 'D0';
      elsif d in (-1, -5, -10) then tipo := 'mensalidade_atrasada'; marco := 'D+' || (-d);
      end if;
      continue when tipo is null;
      if tipo = 'mensalidade_atrasada' then
        assunto := 'Mensalidade do seu site em aberto · ' || c.cliente;
        texto := 'Oi, ' || nome || '! Tudo bem? Aqui é da WebCode 😊' || E'\n\n'
          || 'Não identificamos o pagamento ' || case when p.tipo = 'setup' then 'da implantação' else 'da mensalidade' end
          || ' de ' || public._brl(p.valor) || ' que venceu em ' || to_char(p.vencimento, 'DD/MM/YYYY')
          || ' (' || (-d) || case when -d = 1 then ' dia' else ' dias' end || ' atrás).'
          || case when to_jsonb(p)->>'asaas_link' is not null then E'\n\nPague por aqui (Pix, boleto ou cartão): ' || (to_jsonb(p)->>'asaas_link') else '' end
          || E'\n\nSe já pagou, pode desconsiderar e nos mandar o comprovante. Seu site continua no ar.' || E'\n\n' || contato;
      else
        assunto := case when d = 0 then 'Sua mensalidade vence hoje · ' else 'Sua mensalidade vence em 3 dias · ' end || c.cliente;
        texto := 'Oi, ' || nome || '! Tudo bem? Aqui é da WebCode 😊' || E'\n\n'
          || 'Passando para lembrar ' || case when p.tipo = 'setup' then 'da implantação' else 'da mensalidade do seu site e painel' end
          || ' de ' || public._brl(p.valor) || ', com vencimento ' || case when d = 0 then 'hoje' else 'em ' end
          || case when d = 0 then '' else to_char(p.vencimento, 'DD/MM/YYYY') end || '.'
          || case when to_jsonb(p)->>'asaas_link' is not null then E'\n\nPague por aqui (Pix, boleto ou cartão): ' || (to_jsonb(p)->>'asaas_link')
                  when coalesce(c.forma_pagamento, '') <> '' then E'\n\nForma de pagamento combinada: ' || c.forma_pagamento || '.' else '' end
          || E'\n\n' || contato;
      end if;
      perform public._aviso_criar(c, p.id, tipo, marco, assunto, texto);
      n := n + 1;
    end loop;

    -- Renovação
    antes := c.fim - hoje;
    if c.status = 'ativo' and (antes = greatest(coalesce(c.aviso_dias, 15), 1) or antes = 7) then
      marco := c.fim::text || ':D-' || antes;
      assunto := 'Seu contrato com a WebCode termina em ' || to_char(c.fim, 'DD/MM/YYYY');
      texto := 'Oi, ' || nome || '! Aqui é da WebCode 😊' || E'\n\n'
        || 'O contrato do site e do painel de ' || c.cliente || ' vai até ' || to_char(c.fim, 'DD/MM/YYYY')
        || ' (faltam ' || antes || ' dias). Vamos renovar e manter tudo no ar, com as atualizações e o suporte de sempre?' || E'\n\n'
        || 'Responda esta mensagem ou fale com a gente no WhatsApp: '
        || public._wa_link(coalesce(cfg.whatsapp_webcode, '5569992178522'), 'Oi! Quero renovar o contrato do site de ' || c.cliente || ' 😊');
      perform public._aviso_criar(c, null, 'renovacao', marco, assunto, texto);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public._avisos_diarios(date) from public, anon, authenticated;

-- Confere o retorno dos e-mails enviados (marca erro se o provedor recusou).
create or replace function public._avisos_conferir() returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.avisos a set status = 'erro',
    erro = coalesce(h.error_msg, 'HTTP ' || h.status_code || ': ' || left(coalesce(h.content, ''), 300))
  from net._http_response h
  where a.canal = 'email' and a.status = 'enviado' and a.request_id = h.id
    and (h.status_code is null or h.status_code not between 200 and 299)
    and a.enviado_em > now() - interval '3 days';
end $$;
revoke execute on function public._avisos_conferir() from public, anon, authenticated;

-- Ações do CRM -----------------------------------------------------------------------------
-- Fila de WhatsApp e histórico de e-mails, com o link pronto.
create or replace function public.avisos_lista(p_dias int default 30)
returns table (id uuid, contrato_id uuid, cliente text, tipo text, marco text, canal text, destino text, assunto text,
  texto text, status text, erro text, criado_em timestamptz, enviado_em timestamptz, link text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  return query
  select a.id, a.contrato_id, c.cliente, a.tipo, a.marco, a.canal, a.destino, a.assunto, a.texto, a.status, a.erro,
    a.criado_em, a.enviado_em, case when a.canal = 'whatsapp' then public._wa_link(a.destino, a.texto) end
  from public.avisos a join public.contratos c on c.id = a.contrato_id
  where a.criado_em > now() - make_interval(days => greatest(p_dias, 1))
  order by (a.canal = 'whatsapp' and a.status = 'pendente') desc, a.criado_em desc;
end $$;

-- Marca um WhatsApp como enviado (ou ignorado) depois que a equipe clicou no link.
create or replace function public.aviso_marcar(aid uuid, p_status text default 'enviado') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  if p_status not in ('enviado', 'ignorado', 'pendente') then raise exception 'status inválido'; end if;
  update public.avisos set status = p_status,
    enviado_em = case when p_status = 'enviado' then now() end,
    enviado_por = case when p_status = 'enviado' then auth.uid() end
  where id = aid and canal = 'whatsapp';
end $$;

-- Reenvia um e-mail que deu erro ou ficou sem provedor.
create or replace function public.aviso_reenviar(aid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  perform public._aviso_enviar_email(aid);
end $$;

-- Roda a rotina agora (botão do CRM). Não repete avisos já criados hoje.
create or replace function public.avisos_rodar_agora() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  return public._avisos_diarios(null);
end $$;

-- Mostra se o e-mail está configurado (sem expor a chave).
create or replace function public.avisos_status()
returns table (email_ativo boolean, provedor text, remetente text, ativo boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_equipe() then raise exception 'sem permissão'; end if;
  return query select (c.provedor is not null and coalesce(c.api_key, '') <> '' and coalesce(c.remetente_email, '') <> ''),
    c.provedor, c.remetente_email, c.ativo from public.avisos_config c where c.id = 1;
end $$;

revoke execute on function public.avisos_lista(int), public.aviso_marcar(uuid, text), public.aviso_reenviar(uuid),
  public.avisos_rodar_agora(), public.avisos_status() from public, anon;
grant execute on function public.avisos_lista(int), public.aviso_marcar(uuid, text), public.aviso_reenviar(uuid),
  public.avisos_rodar_agora(), public.avisos_status() to authenticated;

-- Agenda: 9h05 de Brasília (12h05 UTC), logo depois da sincronização diária; conferência às 12h30 UTC.
select cron.schedule('avisos-diarios', '5 12 * * *', 'select public._avisos_diarios()');
select cron.schedule('avisos-conferir', '30 12 * * *', 'select public._avisos_conferir()');

-- Para ligar o e-mail (uma vez, no SQL Editor), por exemplo com o Brevo:
-- update public.avisos_config set provedor = 'brevo', api_key = '<chave>', remetente_email = '<e-mail verificado>',
--   responder_para = '<e-mail da WebCode>' where id = 1;
