-- Liberação do site após pagamento confirmado pelo Asaas (depende de asaas.sql).
-- Regra: só o evento PAYMENT_RECEIVED/PAYMENT_CONFIRMED de uma parcela de implantação (setup) libera
-- o site do cliente. Pagamento marcado à mão no CRM NÃO libera. Quem chama é a api/asaas.js, que já
-- validou o token do webhook; esta função também confere o token (não devolve nada sem ele).

create or replace function public.asaas_site_a_liberar(p_token text, p_evento_id text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg record; e record; pg record; v_slug text;
begin
  select * into cfg from public.asaas_config where id = 1;
  if cfg is null or p_token is null or p_token <> cfg.webhook_token then return null; end if;

  select * into e from public.asaas_eventos where id = p_evento_id;
  if e.id is null or e.evento not in ('PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED') or e.pagamento_id is null then return null; end if;

  select * into pg from public.pagamentos where id = e.pagamento_id;
  if pg.id is null or pg.tipo <> 'setup' or pg.pago_em is null then return null; end if;

  select c.cliente_slug into v_slug from public.contratos c where c.id = pg.contrato_id;
  if coalesce(v_slug, '') = '' then return null; end if;

  return jsonb_build_object('slug', v_slug, 'pagamento_ref', 'asaas:' || coalesce(e.payload->'payment'->>'id', e.cobranca, e.id));
end $$;

revoke execute on function public.asaas_site_a_liberar(text, text) from public;
grant execute on function public.asaas_site_a_liberar(text, text) to anon, authenticated;
