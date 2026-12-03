// Contratos ativos: cada negócio fechado vira um contrato com mensalidades.
// Dados no Supabase do CRM (tabelas contratos, pagamentos, contrato_eventos, planos e a view contratos_resumo).
// Ao mudar um contrato, o banco envia o resumo ao painel do cliente sozinho (ver supabase/contratos.sql).
(() => {
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = n => n == null || n === "" ? "–" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmt = d => d ? String(d).slice(8, 10) + "/" + String(d).slice(5, 7) + "/" + String(d).slice(0, 4) : "–";
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const addMonths = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10); };
const digits = v => String(v || "").replace(/\D/g, "");
const waLink = (num, text) => { let d = digits(num); if (!d) return ""; if (d.length <= 11) d = "55" + d; return `https://api.whatsapp.com/send/?phone=${d}&text=${encodeURIComponent(text)}`; };
const SIT = { ativo: ["Ativo", "ok"], em_atraso: ["Em atraso", "late"], suspenso: ["Suspenso", "susp"], encerrado: ["Encerrado", "off"] };
const PAINEL = "https://webcode-sites.vercel.app/painel";

let sb = null, rows = [], pays = [], evs = [], planos = [], sync = {}, avisos = [], avSt = null, avMsg = "", asa = null, asaMsg = "", asaOpen = false, extra = {}, filtro = "todos", q = "", cur = null, form = null, msg = "", busy = false, loaded = false, err = "";

const css = document.createElement("style");
css.textContent = `
#contratos{padding-bottom:48px}
#contratos[hidden]{display:none}
.ct-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 0}
.ct-bar #ctQ{flex:1 1 220px}
.ct-pill{border-radius:999px;padding:1px 9px;font-size:13px;white-space:nowrap;border:1px solid var(--line);display:inline-block}
.ct-pill.ok{color:var(--ok);border-color:currentColor;background:var(--ok-soft)}
.ct-pill.late{background:var(--acc-soft);border-color:currentColor;color:var(--acc-ink)}
.ct-pill.susp{background:var(--warn-soft);border-color:currentColor;color:var(--warn)}
.ct-pill.off{color:var(--mute)}
.ct-pill.soon{color:var(--warn);border-color:var(--warn)}
.ct-sec{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:12px}
.ct-sec h3{font-size:16px;margin:0 0 10px}
.ct-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.ct-sum div span{display:block;font-size:12px;color:var(--mute)}
.ct-sum div b{font-size:16px}
.ct-pays{width:100%;border-collapse:collapse;font-size:14px}
.ct-pays td,.ct-pays th{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle;cursor:default}
.ct-pays tr.late td{color:var(--acc-ink)}
.ct-pays td:nth-child(3){font-variant-numeric:tabular-nums;white-space:nowrap}
.ct-pays tr.paid td{color:var(--mute)}
.ct-pays input[type=date]{min-height:34px;padding:4px 6px;font-size:14px}
.ct-pays button{min-height:34px;padding:4px 10px;font-size:14px}
.ct-act{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ct-act a{display:inline-flex;align-items:center;min-height:40px;padding:8px 14px;border-radius:8px;border:1px solid var(--line);color:var(--ink);text-decoration:none}
.ct-act a.wa{background:#0a7a4b;border-color:#0a7a4b;color:#fff;font-weight:600}
.ct-ev{list-style:none;margin:0;padding:0;font-size:14px}
.ct-ev li{padding:5px 0;border-bottom:1px solid var(--line)}
.ct-ev li span{color:var(--mute);font-size:12px;margin-right:6px}
.ct-warn{background:var(--warn-soft);border:1px solid light-dark(#f1d9a6,#5a4300);border-radius:8px;padding:10px 12px;font-size:14px;margin-bottom:12px}
#ctPane .pb{padding-top:12px}
.ct-av{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:6px 0 12px}
.ct-av h3{font-size:16px;margin:0 0 4px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ct-av h3 .sp{flex:1}
.ct-av ul{list-style:none;margin:8px 0 0;padding:0}
.ct-av li{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:7px 0;border-top:1px solid var(--line);font-size:14px}
.ct-av li .t{flex:1 1 260px}
.ct-av li a.wa{display:inline-flex;align-items:center;min-height:36px;padding:6px 12px;border-radius:8px;background:#0a7a4b;color:#fff;font-weight:600;text-decoration:none}
.ct-pays a.wa{display:inline-flex;align-items:center;padding:4px 10px;border-radius:8px;background:#0a7a4b;color:#fff;font-weight:600;text-decoration:none}
.ct-av li button{min-height:36px;padding:4px 10px;font-size:14px}
`;
document.head.appendChild(css);

// ---- dados ----
async function load() {
  if (!sb) return;
  const [r, p, e, pl, s] = await Promise.all([
    sb.from("contratos_resumo").select("*").order("criado_em", { ascending: false }),
    sb.from("pagamentos").select("*").order("vencimento"),
    sb.from("contrato_eventos").select("*").order("em", { ascending: false }).limit(500),
    sb.from("planos").select("*").eq("ativo", true).order("ordem"),
    sb.rpc("contratos_sync_status")
  ]);
  const [av, st, ai, cx] = await Promise.all([sb.rpc("avisos_lista", { p_dias: 30 }), sb.rpc("avisos_status"), sb.rpc("asaas_info"),
    sb.from("contratos").select("id,cpf_cnpj,asaas_customer_id,suspenso_auto")]);
  asa = ai.error ? null : (ai.data?.[0] || null);
  extra = Object.fromEntries((cx.error ? [] : cx.data || []).map(x => [x.id, x]));
  avisos = av.error ? [] : (av.data || []);
  avSt = st.error ? null : (st.data?.[0] || null);
  loaded = true;
  err = r.error ? (r.error.code === "42P01" ? "As tabelas de contratos ainda não existem no banco (rode supabase/contratos.sql)." : "Erro ao carregar contratos (" + (r.error.code || r.error.message) + ").") : "";
  rows = (r.data || []).map(c => ({ ...c, ...(extra[c.id] || {}) })); pays = p.data || []; evs = e.data || []; planos = pl.data || [];
  sync = Object.fromEntries((s.data || []).map(x => [x.contrato_id, x]));
  if (cur) cur = rows.find(x => x.id === cur.id) || null;
  draw();
}

function renovaEmBreve(c) { return c.status !== "encerrado" && c.dias_restantes != null && c.dias_restantes <= Math.max(c.aviso_dias || 15, 30); }

// ---- tela ----
function shell() {
  $("#contratos").innerHTML = `<div class="stats" id="ctKpis"></div>
<div class="ct-bar">
  <input id="ctQ" type="search" placeholder="Buscar cliente, slug, WhatsApp" aria-label="Buscar contrato">
  <div class="seg" role="group" aria-label="Filtro" id="ctSeg">${[["todos", "Todos"], ["ativo", "Ativos"], ["em_atraso", "Em atraso"], ["renovar", "Renovar em breve"], ["suspenso", "Suspensos"], ["encerrado", "Encerrados"]].map(([k, t]) => `<button data-f="${k}" aria-pressed="${filtro === k}">${t}</button>`).join("")}</div>
  <button class="pri" id="ctNew">Novo contrato</button>
</div>
<div id="ctAvisos"></div><div id="ctAsaas"></div>
<div class="status" id="ctStatus" style="padding-inline:0"></div>
<div id="ctList"></div>`;
}

function draw() {
  if ($("#contratos").hidden) return;
  if (!$("#ctList")) shell();
  const vivos = rows.filter(c => c.situacao !== "encerrado");
  const mrr = rows.filter(c => c.situacao === "ativo" || c.situacao === "em_atraso").reduce((a, c) => a + Number(c.mensalidade || 0), 0);
  const atras = rows.filter(c => c.situacao === "em_atraso");
  const mes = today().slice(0, 7);
  const recebido = pays.filter(p => p.pago_em && String(p.pago_em).slice(0, 7) === mes).reduce((a, p) => a + Number(p.valor || 0), 0);
  const k = [["Contratos ativos", vivos.filter(c => c.situacao !== "suspenso").length], ["Receita mensal", brl(mrr)], ["Em atraso", `${atras.length} · ${brl(atras.reduce((a, c) => a + Number(c.valor_atrasado || 0), 0))}`, atras.length ? "hot" : ""], ["Renovam em 30 dias", rows.filter(renovaEmBreve).length], ["Recebido no mês", brl(recebido)], ["Suspensos", rows.filter(c => c.situacao === "suspenso").length]];
  $("#ctKpis").innerHTML = k.map(([l, v, c]) => `<div class="stat ${c || ""}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
  window.crm?.count("cContratos", atras.length);
  drawAvisos(); drawAsaas();
  const ql = q.toLowerCase();
  const list = rows.filter(c => (filtro === "todos" || (filtro === "renovar" ? renovaEmBreve(c) : c.situacao === filtro)) && (!ql || [c.cliente, c.responsavel, c.cliente_slug, c.whatsapp, c.email].join(" ").toLowerCase().includes(ql)));
  $("#ctStatus").textContent = err || (!loaded ? "Carregando contratos…" : rows.length ? `${list.length} de ${rows.length} contratos` : "");
  if (loaded && !rows.length && !err) {
    $("#ctList").innerHTML = `<div class="empty" style="margin-inline:0"><h2 style="font-size:20px">Nenhum contrato ainda</h2><p>Abra um lead no funil e clique em <b>Fechar negócio</b>, ou use <b>Novo contrato</b>. O contrato nasce com o setup e as mensalidades, e o resumo aparece sozinho em Configurações no painel do cliente.</p></div>`;
    return;
  }
  $("#ctList").innerHTML = `<div class="tbl"><table class="stack"><thead><tr><th>Cliente</th><th>Plano</th><th class="num">Mensalidade</th><th>Próx. vencimento</th><th>Fim do contrato</th><th>Situação</th><th>Painel</th></tr></thead><tbody>${list.map(c => {
    const [sl, sc] = SIT[c.situacao] || [c.situacao, ""];
    const s = sync[c.id];
    const painel = !c.cliente_slug ? `<span class="note">sem painel</span>` : s?.ok === false ? `<span class="ct-pill late" title="${esc(s.erro || "")}">erro</span>` : s?.ok ? `<span class="ct-pill ok">/${esc(c.cliente_slug)}</span>` : `<span class="note">/${esc(c.cliente_slug)}…</span>`;
    return `<tr data-ct="${esc(c.id)}"><td><b>${esc(c.cliente)}</b>${c.responsavel ? `<br><span class="note">${esc(c.responsavel)}</span>` : ""}</td><td>${esc(c.plano || "")}</td><td class="num">${brl(c.mensalidade)}</td><td>${fmt(c.proximo_vencimento)}${c.parcelas_atrasadas ? `<br><span class="note">${c.parcelas_atrasadas} em aberto há ${c.dias_atraso} dias</span>` : ""}</td><td>${fmt(c.fim)}<br><span class="${renovaEmBreve(c) ? "ct-pill soon" : "note"}">${c.dias_restantes >= 0 ? `faltam ${c.dias_restantes} dias` : `venceu há ${-c.dias_restantes} dias`}</span></td><td><span class="ct-pill ${sc}">${esc(sl)}</span></td><td>${painel}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

// ---- avisos automáticos (supabase/avisos.sql) ----
const AV = { mensalidade_vencendo: "Vence em 3 dias", mensalidade_hoje: "Vence hoje", mensalidade_atrasada: "Atrasada", renovacao: "Renovação" };
const avTipo = a => (AV[a.tipo] || a.tipo) + (a.tipo === "mensalidade_atrasada" ? " (" + a.marco + ")" : a.tipo === "renovacao" ? " (" + String(a.marco).split(":")[1] + ")" : "");
const AVST = { pendente: "pendente", enviado: "enviado", erro: "erro", sem_provedor: "e-mail desligado", ignorado: "ignorado" };
function drawAvisos() {
  const box = $("#ctAvisos"); if (!box) return;
  if (!avSt && !avisos.length) { box.innerHTML = ""; return; }
  const fila = avisos.filter(a => a.canal === "whatsapp" && a.status === "pendente");
  const mails = avisos.filter(a => a.canal === "email");
  const erros = mails.filter(a => a.status === "erro").length;
  const emailInfo = avSt?.email_ativo ? `E-mail automático ligado (${esc(avSt.provedor)}, de ${esc(avSt.remetente)}).` : "E-mail automático desligado: falta a chave do provedor de e-mail.";
  box.innerHTML = `<div class="ct-av"><h3>Avisos automáticos <span class="ct-pill ${fila.length ? "soon" : "ok"}">${fila.length} no WhatsApp para enviar</span>${erros ? `<span class="ct-pill late">${erros} e-mail com erro</span>` : ""}<span class="sp"></span><button id="ctAvRun">Gerar avisos de hoje</button></h3>
<p class="note">Todo dia às 9h a rotina cria os avisos de mensalidade (3 dias antes, no dia, e 1, 5 e 10 dias de atraso) e de renovação. ${emailInfo} ${mails.length ? `${mails.filter(a => a.status === "enviado").length} e-mails enviados nos últimos 30 dias.` : ""} ${esc(avMsg)}</p>
${fila.length ? `<ul>${fila.map(a => `<li><span class="t"><b>${esc(a.cliente)}</b> · ${esc(avTipo(a))}<br><span class="note">${esc(String(a.texto).split("\n").filter(Boolean)[1] || "")}</span></span><a class="wa" href="${esc(a.link)}" target="_blank" rel="noopener" data-avsent="${esc(a.id)}">Enviar no WhatsApp</a><button data-avskip="${esc(a.id)}">Ignorar</button></li>`).join("")}</ul>` : ""}</div>`;
}
async function avMark(id, st) {
  const { error } = await sb.rpc("aviso_marcar", { aid: id, p_status: st });
  avMsg = error ? "Não marcou: " + (error.message || error.code) : "";
  await load(); if (form) paneDraw();
}
document.addEventListener("click", async e => {
  const t = e.target;
  if (t.dataset?.avsent) { setTimeout(() => avMark(t.dataset.avsent, "enviado"), 300); return; }
  if (t.dataset?.avskip) { avMark(t.dataset.avskip, "ignorado"); return; }
  if (t.dataset?.avretry) { const { error } = await sb.rpc("aviso_reenviar", { aid: t.dataset.avretry }); msg = error ? "Não reenviou: " + (error.message || error.code) : "E-mail reenviado."; await load(); if (form) paneDraw(); return; }
  if (t.id === "ctAvRun") {
    t.disabled = true; avMsg = "Gerando…"; drawAvisos();
    const { error } = await sb.rpc("avisos_rodar_agora");
    avMsg = error ? "Não gerou: " + (error.message || error.code) : "Avisos de hoje conferidos.";
    await load();
  }
});

// ---- cobrança pelo Asaas (supabase/asaas.sql + api/asaas.js) ----
const WEBHOOK = location.origin + "/api/asaas";
const ASST = { PENDING: "aguardando", OVERDUE: "vencida no Asaas", RECEIVED: "paga no Asaas", CONFIRMED: "paga no Asaas", RECEIVED_IN_CASH: "baixada no Asaas", REFUNDED: "estornada", DELETED: "removida no Asaas" };
function drawAsaas() {
  const box = $("#ctAsaas"); if (!box) return;
  if (!asa) { box.innerHTML = ""; return; }
  const semCpf = rows.filter(c => (c.status === "ativo" || c.status === "suspenso") && !String(c.cpf_cnpj || "").replace(/\D/g, "")).length;
  const pill = !asa.tem_chave ? `<span class="ct-pill soon">sem chave</span>` : asa.ativo ? `<span class="ct-pill ok">ligado · ${asa.ambiente === "producao" ? "produção" : "teste (sandbox)"}</span>` : `<span class="ct-pill off">pausado</span>`;
  const erros = asa.erros || [];
  box.innerHTML = `<div class="ct-av"><h3>Cobrança pelo Asaas ${pill}${erros.length ? `<span class="ct-pill late">${erros.length} erro${erros.length > 1 ? "s" : ""}</span>` : ""}<span class="sp"></span><button id="asaToggle" aria-expanded="${asaOpen}">${asaOpen ? "Fechar" : asa.tem_chave ? "Configurar" : "Ligar"}</button></h3>
<p class="note">${asa.tem_chave ? `As cobranças (Pix, boleto ou cartão) são criadas sozinhas ${esc(asa.dias_antes)} dias antes do vencimento e o pagamento é confirmado aqui sem você mexer. ${asa.suspender_apos_dias > 0 ? `Parcela vencida há mais de ${esc(asa.suspender_apos_dias)} dias suspende o painel do cliente (o site continua no ar) e libera sozinho quando pagar.` : "Suspensão automática desligada."} ${asa.ultimo_evento ? "Último aviso do Asaas: " + new Date(asa.ultimo_evento).toLocaleString("pt-BR") + "." : "O Asaas ainda não mandou nenhum aviso (confira o webhook)."}${semCpf ? ` <b>${semCpf} contrato${semCpf > 1 ? "s" : ""} sem CPF/CNPJ</b>: sem ele o Asaas não cria a cobrança.` : ""}` : "Cole a chave da API do Asaas para gerar os links de pagamento e confirmar os pagamentos sozinho."} ${esc(asaMsg)}</p>
${erros.length ? `<ul>${erros.slice(0, 5).map(e => { const c = rows.find(x => x.id === e.ref) || rows.find(x => pays.some(p => p.id === e.ref && p.contrato_id === x.id)); return `<li><span class="t"><b>${esc(c?.cliente || "")}</b> · ${e.tipo === "cliente" ? "cadastro do cliente" : e.tipo === "cobranca" ? "criar cobrança" : "baixa manual"}<br><span class="note">${esc(e.erro || "")}</span></span></li>`; }).join("")}</ul>` : ""}
${asaOpen ? `<div class="grid" style="margin-top:10px">
<label class="w">Chave da API ${asa.tem_chave ? `(atual termina em …${esc(asa.chave_fim)})` : ""}<input id="asaKey" type="password" autocomplete="off" placeholder="$aact_..."><span class="note">No Asaas: Integrações &gt; Chaves de API. Chave de teste começa com $aact_hmlg_, de produção com $aact_prod_. Ela fica guardada só no banco; ninguém consegue lê-la de volta pelo CRM.</span></label>
<label>Criar a cobrança quantos dias antes do vencimento<input id="asaDias" type="number" value="${esc(asa.dias_antes)}"></label>
<label>Suspender o painel após quantos dias de atraso (0 = nunca)<input id="asaSusp" type="number" value="${esc(asa.suspender_apos_dias)}"></label>
<label class="w">Webhook (no Asaas: Integrações &gt; Webhooks &gt; Adicionar, eventos de Cobranças)<input readonly value="${esc(WEBHOOK)}" onclick="this.select()"><span class="note">Token de autenticação do webhook (copie e cole no mesmo formulário):</span><input readonly value="${esc(asa.webhook_token)}" onclick="this.select()"></label>
</div><div class="ct-act" style="margin-top:10px"><button class="pri" id="asaSave">Salvar</button>${asa.tem_chave ? `<button id="asaRun">Gerar cobranças agora</button><button id="asaPause">${asa.ativo ? "Pausar" : "Retomar"}</button>` : ""}</div>` : ""}</div>`;
}
document.addEventListener("click", async e => {
  const t = e.target; if (!sb) return;
  const call = async (fn, ok) => { asaMsg = "Salvando…"; drawAsaas(); const { error } = await fn(); asaMsg = error ? "Não salvou: " + (error.message || error.code) : ok; await load(); };
  if (t.id === "asaToggle") { asaOpen = !asaOpen; asaMsg = ""; drawAsaas(); }
  else if (t.id === "asaSave") {
    const key = $("#asaKey").value.trim(), dias = Number($("#asaDias").value), susp = Number($("#asaSusp").value);
    await call(() => sb.rpc("asaas_configurar", { p_api_key: key || null, p_dias_antes: Number.isFinite(dias) ? dias : null, p_suspender_apos_dias: Number.isFinite(susp) ? susp : null }), key ? "Chave salva. As cobranças começam a ser criadas no próximo minuto." : "Salvo.");
  }
  else if (t.id === "asaRun") await call(() => sb.rpc("asaas_sincronizar_agora"), "Pedidos enviados ao Asaas. Os links aparecem em até 1 minuto.");
  else if (t.id === "asaPause") await call(() => sb.rpc("asaas_configurar", { p_ativo: !asa.ativo }), asa.ativo ? "Cobrança automática pausada." : "Cobrança automática retomada.");
});

// ---- painel lateral ----
const pane = document.createElement("aside");
pane.id = "ctPane"; pane.setAttribute("aria-label", "Contrato"); pane.setAttribute("aria-hidden", "true");
pane.innerHTML = `<div class="ph"><div style="flex:1"><h2 id="ctTitle"></h2><div class="m" id="ctMeta"></div></div><button id="ctClose" aria-label="Fechar">Fechar</button></div><div class="pb" id="ctBody"></div><div class="pf"><span class="note" id="ctMsg"></span><span class="sp"></span><button class="pri" id="ctSave">Salvar</button></div>`;
pane.style.cssText = "position:fixed;top:0;right:0;bottom:0;width:min(760px,100%);background:var(--panel);z-index:21;transform:translateX(100%);transition:transform .2s cubic-bezier(.2,.8,.2,1);display:flex;flex-direction:column";
document.body.appendChild(pane);
const ov = document.createElement("div");
ov.style.cssText = "position:fixed;inset:0;background:rgba(5,10,30,.45);display:none;z-index:20";
document.body.appendChild(ov);
function openPane() { pane.style.transform = "none"; pane.style.boxShadow = "-12px 0 32px -16px rgba(5,10,30,.35)"; ov.style.display = "block"; pane.setAttribute("aria-hidden", "false"); $("#ctClose").focus(); }
function closePane() { pane.style.transform = "translateX(100%)"; pane.style.boxShadow = "none"; ov.style.display = "none"; pane.setAttribute("aria-hidden", "true"); cur = null; form = null; msg = ""; }

function field(k, label, o = {}) {
  const v = form[k] ?? "";
  const w = o.w ? "w" : "";
  let input;
  if (o.opts) input = `<select data-f="${k}">${o.opts.map(([val, t]) => `<option value="${esc(val)}" ${String(val) === String(v) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  else if (o.t) input = `<textarea data-f="${k}">${esc(v)}</textarea>`;
  else input = `<input data-f="${k}" type="${o.type || "text"}" ${o.type === "number" ? 'step="any" inputmode="decimal"' : ""} value="${esc(v)}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ""}>`;
  return `<label class="${w}">${esc(label)}${input}${o.help ? `<span class="note">${o.help}</span>` : ""}</label>`;
}

function newForm(lead) {
  const pl = planos[0] || { id: "", nome: "", setup: 0, mensalidade: 0, meses: 6 };
  const ini = today();
  const prim = addMonths(ini, 1);
  form = {
    _new: true, lead_id: lead?.id || "", cliente: lead?.name || "", responsavel: lead?.owner || "", whatsapp: lead?.whatsapp || "", email: lead?.email || "", instagram: lead?.instagram || "",
    cliente_slug: lead?.config?.slug || "", plano_id: pl.id, plano: pl.nome, setup: pl.setup, mensalidade: pl.mensalidade, meses: pl.meses,
    inicio: ini, primeira_mensalidade: prim, dia_vencimento: Number(prim.slice(8, 10)), aviso_dias: 15, forma_pagamento: "Pix", setup_pago: "nao", notas: ""
  };
  cur = null; msg = ""; paneDraw(); openPane();
}

// O Instagram fica no lead de origem (data.instagram); o contrato mostra e edita esse mesmo campo.
const leadDe = c => c?.lead_id ? (window.crm?.leads || []).find(l => l.id === c.lead_id) : null;
const igField = () => form.lead_id || cur?.lead_id ? field("instagram", "Instagram", { ph: "@perfil ou link do perfil" }) : "";
async function salvarInstagram(leadId) {
  if (!leadId || !("instagram" in (form || {}))) return true;
  const novo = String(form.instagram || "").trim();
  const { data, error } = await sb.from("leads").select("data").eq("id", leadId).maybeSingle();
  if (error || !data) return false;
  if ((data.data?.instagram || "") === novo) return true;
  const { error: e2 } = await sb.from("leads").update({ data: { ...data.data, instagram: novo, updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() }).eq("id", leadId);
  return !e2;
}
function openContrato(id) {
  cur = rows.find(c => c.id === id); if (!cur) return;
  form = { instagram: leadDe(cur)?.instagram || "", cpf_cnpj: cur.cpf_cnpj || "", cliente: cur.cliente, responsavel: cur.responsavel, whatsapp: cur.whatsapp, email: cur.email, cliente_slug: cur.cliente_slug, plano: cur.plano, dia_vencimento: cur.dia_vencimento, aviso_dias: cur.aviso_dias, forma_pagamento: cur.forma_pagamento, notas: cur.notas, renovar_meses: 6, renovar_valor: cur.mensalidade };
  msg = ""; paneDraw(); openPane();
}

function paneDraw() {
  $("#ctMsg").textContent = msg;
  $("#ctSave").textContent = form?._new ? "Fechar negócio" : "Salvar";
  $("#ctSave").disabled = busy;
  if (form?._new) {
    $("#ctTitle").textContent = form.cliente ? "Fechar negócio: " + form.cliente : "Novo contrato";
    $("#ctMeta").textContent = form.lead_id ? "Lead " + form.lead_id : "Sem lead de origem";
    const opts = planos.map(p => [p.id, `${p.nome} · ${brl(p.setup)} + ${brl(p.mensalidade)}/mês · ${p.meses} meses`]);
    $("#ctBody").innerHTML = `<div class="ct-sec"><h3>Cliente</h3><div class="grid">${field("cliente", "Nome do cliente", { w: 1 })}${field("responsavel", "Responsável")}${field("whatsapp", "WhatsApp (só números)")}${field("email", "E-mail")}${igField()}${field("cliente_slug", "Endereço do painel (slug)", { ph: "ex.: meta-sun", help: "O mesmo slug do site (webcode-sites.vercel.app/<b>slug</b>). Deixe vazio se o painel ainda não foi criado." })}${field("cpf_cnpj", "CPF ou CNPJ", { help: "Necessário para gerar a cobrança no Asaas." })}</div></div>
<div class="ct-sec"><h3>Plano e valores</h3><div class="grid">${opts.length ? field("plano_id", "Plano", { w: 1, opts: [...opts, ["", "Personalizado"]] }) : ""}${field("plano", "Nome do plano")}${field("meses", "Duração (meses)", { type: "number" })}${field("setup", "Setup (R$)", { type: "number" })}${field("mensalidade", "Mensalidade (R$)", { type: "number" })}${field("setup_pago", "Setup já pago?", { opts: [["nao", "Ainda não"], ["sim", "Sim, recebido hoje"]] })}${field("forma_pagamento", "Forma de pagamento", { opts: [["Pix", "Pix"], ["Boleto", "Boleto"], ["Cartão", "Cartão"], ["Transferência", "Transferência"]] })}</div></div>
<div class="ct-sec"><h3>Datas</h3><div class="grid">${field("inicio", "Início do contrato", { type: "date" })}${field("primeira_mensalidade", "1ª mensalidade", { type: "date" })}${field("dia_vencimento", "Dia do vencimento", { type: "number" })}${field("aviso_dias", "Avisar o cliente quantos dias antes da renovação", { type: "number" })}${field("notas", "Observações", { w: 1, t: 1 })}</div>
<p class="note">Fim do contrato: <b>${fmt(form.inicio && form.meses ? addMonths(form.inicio, Number(form.meses)) : "")}</b>. Serão geradas ${Number(form.meses) || 0} mensalidades a partir de ${fmt(form.primeira_mensalidade)}.</p></div>`;
    return;
  }
  const c = cur; if (!c) return;
  const [sl, sc] = SIT[c.situacao] || [c.situacao, ""];
  $("#ctTitle").textContent = c.cliente;
  $("#ctMeta").innerHTML = `<span class="ct-pill ${sc}">${esc(sl)}</span> ${esc(c.plano || "")}${c.lead_id ? " · lead " + esc(c.lead_id) : ""}${window.crm?.ig(leadDe(c)?.instagram) ? ` · <a href="${esc(window.crm.igLink(leadDe(c).instagram))}" target="_blank" rel="noopener">@${esc(window.crm.ig(leadDe(c).instagram))}</a>` : ""}`;
  const ps = pays.filter(p => p.contrato_id === c.id);
  const s = sync[c.id];
  const first = String(c.responsavel || c.cliente || "").trim().split(/\s+/)[0];
  const cobrar = waLink(c.whatsapp, `Oi, ${first}! Tudo bem? Aqui é da WebCode 😊 Passando para lembrar da mensalidade do site de ${brl(c.proximo_valor ?? c.mensalidade)} com vencimento em ${fmt(c.proximo_vencimento)}. Qualquer dúvida é só chamar!`);
  const renovar = waLink(c.whatsapp, `Oi, ${first}! Aqui é da WebCode 😊 Seu contrato do site e do painel vai até ${fmt(c.fim)}. Vamos renovar por mais ${c.meses >= 12 ? 12 : 6} meses e manter tudo no ar? Posso te mandar os detalhes?`);
  $("#ctBody").innerHTML = `${c.situacao === "suspenso" ? `<div class="ct-warn">O acesso deste cliente ao painel está <b>suspenso</b>${c.suspenso_auto ? " automaticamente por atraso; volta sozinho quando o pagamento entrar" : ""}. O site continua no ar.</div>` : ""}${s?.ok === false ? `<div class="ct-warn">O painel do cliente não recebeu a última atualização: ${esc(s.erro || "erro")}. Confira o slug e clique em Reenviar ao painel.</div>` : ""}
<div class="ct-sec"><h3>Resumo</h3><div class="ct-sum">
<div><span>Mensalidade</span><b>${brl(c.mensalidade)}</b></div><div><span>Setup</span><b>${brl(c.setup)}</b></div>
<div><span>Início</span><b>${fmt(c.inicio)}</b></div><div><span>Fim (${c.meses} meses)</span><b>${fmt(c.fim)}</b></div>
<div><span>Tempo restante</span><b>${c.dias_restantes >= 0 ? c.dias_restantes + " dias" : "venceu há " + -c.dias_restantes + " dias"}</b></div>
<div><span>Próximo vencimento</span><b>${fmt(c.proximo_vencimento)}</b></div>
<div><span>Em aberto vencido</span><b>${brl(c.valor_atrasado)}</b></div><div><span>Total recebido</span><b>${brl(c.total_pago)}</b></div>
</div></div>
<div class="ct-sec"><h3>Acesso ao painel</h3><div class="ct-act">
${c.status === "suspenso" ? `<button class="pri" data-a="reativar">Liberar acesso</button>` : c.status === "ativo" ? `<button data-a="suspender">Suspender acesso</button>` : ""}
${c.status !== "encerrado" ? `<button data-a="encerrar">Encerrar contrato</button>` : `<button data-a="reativar">Reabrir contrato</button>`}
${c.cliente_slug ? `<button data-a="sync">Reenviar ao painel</button><a href="${esc(PAINEL)}" target="_blank" rel="noopener">Abrir painel</a>` : ""}
</div><p class="note">${c.cliente_slug ? `Painel <b>/${esc(c.cliente_slug)}</b>: ${s?.ok ? "sincronizado em " + new Date(s.em).toLocaleString("pt-BR") : s?.ok === false ? "erro na última sincronização" : "aguardando sincronização"}.` : "Sem painel vinculado: preencha o slug abaixo para o cliente ver o contrato."} Suspenso ou encerrado bloqueia o painel do cliente; o site continua no ar.</p></div>
${c.cliente_slug ? `<div class="ct-sec"><h3>Site e acesso</h3><div class="ct-act"><button data-site="status">Ver situação</button><button data-site="copiar_link">Copiar link</button><button data-site="revelar">Mostrar senha</button></div><div class="ct-act"><input id="ctSenhaNova" type="text" autocomplete="off" spellcheck="false" maxlength="64" placeholder="Nova senha (8 a 64 caracteres)" aria-label="Nova senha do site"><button class="pri" data-site="definir">Definir senha</button></div><div id="ctSite" class="note" aria-live="polite"></div><p class="note">O site fica privado até o pagamento da implantação ser confirmado pelo Asaas. A senha aparece só aqui, para a equipe, e não é guardada. Definir uma senha nova derruba o acesso de quem já entrou: a senha anterior deixa de funcionar.</p></div>` : ""}
${c.cliente_slug && c.status !== "encerrado" ? `<div class="ct-sec" id="pacBox"></div>` : ""}
<div class="ct-sec"><h3>Pagamentos</h3><table class="ct-pays"><thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th><th>Situação</th><th></th></tr></thead><tbody>${ps.map(p => {
    const late = !p.pago_em && p.vencimento < today();
    return `<tr class="${p.pago_em ? "paid" : late ? "late" : ""}"><td>${p.tipo === "setup" ? "Setup" : p.tipo === "mensalidade" ? "Mensalidade " + (p.parcela ?? "") : "Avulso"}</td><td>${fmt(p.vencimento)}</td><td>${brl(p.valor)}</td><td>${p.pago_em ? "Pago em " + fmt(p.pago_em) + (p.forma ? " · " + esc(p.forma) : "") : late ? "Atrasado" : "Em aberto"}${p.asaas_status ? `<br><span class="note">${esc(ASST[p.asaas_status] || p.asaas_status)}</span>` : ""}${!p.pago_em && p.asaas_link ? `<br><a href="${esc(p.asaas_link)}" target="_blank" rel="noopener">Link de pagamento</a> · <a href="${esc(waLink(c.whatsapp, `Oi, ${first}! Aqui é da WebCode 😊 Segue o link para pagar ${p.tipo === "setup" ? "a implantação" : "a mensalidade"} de ${brl(p.valor)} (vencimento ${fmt(p.vencimento)}) por Pix, boleto ou cartão: ${p.asaas_link}`))}" target="_blank" rel="noopener">enviar no WhatsApp</a>` : ""}</td><td style="white-space:nowrap">${p.pago_em ? `<button data-undo="${esc(p.id)}">Desfazer</button>` : `<input type="date" data-dt="${esc(p.id)}" value="${today()}" aria-label="Data do pagamento"> <button class="pri" data-pay="${esc(p.id)}">Confirmar</button>`}</td></tr>`;
  }).join("")}</tbody></table></div>
<div class="ct-sec"><h3>Renovação</h3><div class="grid">${field("renovar_meses", "Renovar por (meses)", { type: "number" })}${field("renovar_valor", "Nova mensalidade (R$)", { type: "number" })}</div><div class="ct-act" style="margin-top:10px"><button class="pri" data-a="renovar">Confirmar renovação</button>${c.whatsapp ? `<a class="wa" href="${esc(renovar)}" target="_blank" rel="noopener">Propor renovação no WhatsApp</a><a href="${esc(cobrar)}" target="_blank" rel="noopener">Lembrar mensalidade</a>` : ""}</div><p class="note">A renovação soma os meses ao contrato e gera as próximas mensalidades. O cliente é avisado no painel, por e-mail e na fila do WhatsApp ${esc(c.aviso_dias)} e 7 dias antes do fim.</p></div>
<div class="ct-sec"><h3>Dados do contrato</h3><div class="grid">${field("cliente", "Nome do cliente", { w: 1 })}${field("responsavel", "Responsável")}${field("whatsapp", "WhatsApp (só números)")}${field("email", "E-mail")}${igField()}${field("cliente_slug", "Endereço do painel (slug)", { ph: "ex.: meta-sun" })}${field("cpf_cnpj", "CPF ou CNPJ (para cobrar pelo Asaas)")}${field("plano", "Nome do plano")}${field("forma_pagamento", "Forma de pagamento")}${field("dia_vencimento", "Dia do vencimento", { type: "number", help: "Vale para as próximas renovações." })}${field("aviso_dias", "Avisar quantos dias antes da renovação", { type: "number" })}${field("notas", "Observações", { w: 1, t: 1 })}</div></div>
<div class="ct-sec"><h3>Avisos enviados</h3>${(() => { const l = avisos.filter(a => a.contrato_id === c.id); return l.length ? `<table class="ct-pays"><tbody>${l.map(a => `<tr><td>${new Date(a.criado_em).toLocaleDateString("pt-BR")}</td><td>${esc(avTipo(a))}</td><td>${a.canal === "email" ? "E-mail" : "WhatsApp"}</td><td>${esc(AVST[a.status] || a.status)}${a.erro ? `<br><span class="note">${esc(a.erro)}</span>` : ""}</td><td style="white-space:nowrap">${a.canal === "whatsapp" && a.status === "pendente" ? `<a class="wa" style="min-height:34px" href="${esc(a.link)}" target="_blank" rel="noopener" data-avsent="${esc(a.id)}">Enviar</a>` : a.canal === "email" && (a.status === "erro" || a.status === "sem_provedor") ? `<button data-avretry="${esc(a.id)}">Reenviar</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="note">Nenhum aviso nos últimos 30 dias. ${c.email ? "" : "Sem e-mail cadastrado: os avisos saem só pela fila do WhatsApp."}</p>`; })()}</div>
<div class="ct-sec"><h3>Histórico</h3><ul class="ct-ev">${evs.filter(e => e.contrato_id === c.id).map(e => `<li><span>${new Date(e.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>${esc(e.tipo)}${e.detalhe ? ": " + esc(e.detalhe) : ""}</li>`).join("") || "<li>Nada ainda.</li>"}</ul></div>`;
  if (window.painelAcessoUI && pane.querySelector("#pacBox")) window.painelAcessoUI.montar(pane.querySelector("#pacBox"), { tipo: "contrato", id: c.id, nome: c.cliente || "", email: c.email || "", sb, valores: { plano: c.plano, setup: c.setup, mensalidade: c.mensalidade, meses: c.meses } });
}

async function run(fn, ok) {
  if (busy) return; busy = true; msg = "Salvando…"; paneDraw();
  try { const { error } = await fn(); if (error) throw error; msg = ok; await load(); }
  catch (e) { msg = "Não salvou: " + (e?.message || e?.code || "erro"); }
  busy = false; if (form) paneDraw();
}

async function save() {
  if (!sb || !form) return;
  const num = v => v === "" || v == null ? null : Number(v);
  if (form._new) {
    if (!String(form.cliente || "").trim()) { msg = "Preencha o nome do cliente."; paneDraw(); return; }
    if (!(num(form.meses) > 0)) { msg = "Informe a duração em meses."; paneDraw(); return; }
    const p = { lead_id: form.lead_id, cliente: form.cliente.trim(), responsavel: form.responsavel, whatsapp: digits(form.whatsapp), email: form.email, cliente_slug: form.cliente_slug, plano: form.plano, setup: num(form.setup) || 0, mensalidade: num(form.mensalidade) || 0, meses: num(form.meses), inicio: form.inicio || today(), primeira_mensalidade: form.primeira_mensalidade || null, dia_vencimento: num(form.dia_vencimento) || null, aviso_dias: num(form.aviso_dias) ?? 15, forma_pagamento: form.forma_pagamento, setup_pago: form.setup_pago === "sim", notas: form.notas };
    if (busy) return; busy = true; msg = "Criando contrato…"; paneDraw();
    const { data, error } = await sb.rpc("fechar_negocio", { p });
    busy = false;
    if (error) { msg = "Não criou: " + (error.message || error.code); paneDraw(); return; }
    if (digits(form.cpf_cnpj)) await sb.from("contratos").update({ cpf_cnpj: digits(form.cpf_cnpj) }).eq("id", data);
    const igOk = await salvarInstagram(form.lead_id);
    await load(); location.hash = "contratos"; openContrato(data); msg = igOk ? "Contrato criado." : "Contrato criado, mas o Instagram não foi salvo no lead."; paneDraw();
    return;
  }
  const ch = { cliente: String(form.cliente || "").trim(), responsavel: form.responsavel || null, whatsapp: digits(form.whatsapp) || null, email: form.email || null, cliente_slug: String(form.cliente_slug || "").trim().toLowerCase() || null, plano: form.plano || null, forma_pagamento: form.forma_pagamento || null, dia_vencimento: num(form.dia_vencimento) || cur.dia_vencimento, aviso_dias: num(form.aviso_dias) ?? cur.aviso_dias, notas: form.notas || null };
  if ("cpf_cnpj" in (extra[cur.id] || {})) ch.cpf_cnpj = digits(form.cpf_cnpj) || null;
  if (ch.cpf_cnpj && ![11, 14].includes(ch.cpf_cnpj.length)) { msg = "CPF tem 11 números e CNPJ tem 14."; paneDraw(); return; }
  if (!ch.cliente) { msg = "Preencha o nome do cliente."; paneDraw(); return; }
  if (!(await salvarInstagram(cur.lead_id))) { msg = "Não salvei o Instagram no lead. Tente de novo."; paneDraw(); return; }
  await run(() => sb.from("contratos").update(ch).eq("id", cur.id), "Salvo. O painel do cliente já foi avisado.");
}

// Acesso ao site do contrato (api/previa-acesso.js). A senha é texto (textContent): nunca vai a innerHTML.
// Mesmas regras do servidor (api/previa-acesso.js e sites-webcode): 8 a 64 caracteres, sem espaço nas pontas.
const SENHA_MIN_TELA = 8, SENHA_MAX_TELA = 64;
function erroSenhaTela(s) {
  if (s !== s.trim()) return "A senha não pode começar nem terminar com espaço.";
  const n = [...s].length;
  if (n < SENHA_MIN_TELA) return `A senha precisa ter pelo menos ${SENHA_MIN_TELA} caracteres.`;
  if (n > SENHA_MAX_TELA) return `A senha pode ter no máximo ${SENHA_MAX_TELA} caracteres.`;
  return null;
}

async function siteAcao(acao) {
  if (!cur?.cliente_slug || busy) return;
  const box = pane.querySelector("#ctSite");
  let senha = null;
  if (acao === "definir") {
    senha = pane.querySelector("#ctSenhaNova")?.value ?? "";
    const erro = erroSenhaTela(senha);
    if (erro) { if (box) box.textContent = erro; return; }
    if (!confirm(`Definir a nova senha de /${cur.cliente_slug}? A senha anterior deixa de funcionar e quem já entrou precisa usar a nova.`)) return;
  }
  if (box) box.textContent = "Consultando…";
  busy = true;
  try {
    const { data } = await sb.auth.getSession();
    const jwt = data?.session?.access_token;
    if (!jwt) throw new Error("sessão expirou; entre de novo");
    const corpo = { acao, contrato_id: cur.id };
    if (senha !== null) corpo.senha = senha;
    const r = await fetch("/api/previa-acesso", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + jwt },
      body: JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.erro || "não deu");
    if (acao === "definir") { const campo = pane.querySelector("#ctSenhaNova"); if (campo) campo.value = ""; }
    if (acao === "copiar_link") {
      await navigator.clipboard?.writeText(j.link);
      if (box) box.textContent = "Link copiado: " + j.link;
    } else if (box) {
      mostraSite(box, j, acao);
    }
  } catch (e) {
    if (box) box.textContent = "Não foi: " + (e?.message || "erro");
  } finally {
    busy = false;
  }
}

function mostraSite(box, j, acao) {
  box.replaceChildren();
  const linha = (texto) => { const p = document.createElement("div"); p.textContent = texto; box.appendChild(p); return p; };
  if (acao === "status") linha(`Situação: ${j.modo === "publico" ? "pública" : "privada (com senha)"} · versão ${j.versao}`);
  if (j.senha) {
    const p = linha("Senha: ");
    const code = document.createElement("code");
    code.textContent = j.senha;
    const b = document.createElement("button");
    b.textContent = "Copiar senha";
    b.onclick = () => navigator.clipboard?.writeText(j.senha);
    p.append(code, " ", b);
  }
  if (j.link) {
    const p = linha("Link: ");
    const a = document.createElement("a");
    a.href = j.link; a.target = "_blank"; a.rel = "noopener"; a.textContent = j.link;
    p.appendChild(a);
  }
}

pane.addEventListener("input", e => {
  const k = e.target.dataset.f; if (!k || !form) return;
  form[k] = e.target.value;
  if (k === "plano_id" && form._new) { const p = planos.find(x => x.id === form.plano_id); if (p) Object.assign(form, { plano: p.nome, setup: p.setup, mensalidade: p.mensalidade, meses: p.meses }); paneDraw(); }
  if (form._new && (k === "inicio" || k === "meses")) { if (k === "inicio" && form.inicio) { form.primeira_mensalidade = addMonths(form.inicio, 1); form.dia_vencimento = Number(form.primeira_mensalidade.slice(8, 10)); } paneDraw(); }
  if (form._new && k === "primeira_mensalidade" && form.primeira_mensalidade) { form.dia_vencimento = Number(form.primeira_mensalidade.slice(8, 10)); paneDraw(); }
});
pane.addEventListener("click", e => {
  const t = e.target;
  if (t.dataset.pay) { const dt = pane.querySelector(`[data-dt="${t.dataset.pay}"]`)?.value || today(); run(() => sb.rpc("confirmar_pagamento", { pid: t.dataset.pay, p_pago_em: dt, p_forma: cur?.forma_pagamento || null }), "Pagamento confirmado."); }
  else if (t.dataset.undo) run(() => sb.rpc("desfazer_pagamento", { pid: t.dataset.undo }), "Pagamento desfeito.");
  else if (t.dataset.a === "suspender") { if (confirm(`Suspender o acesso de ${cur.cliente} ao painel? O site continua no ar.`)) run(() => sb.from("contratos").update({ status: "suspenso" }).eq("id", cur.id), "Acesso suspenso."); }
  else if (t.dataset.a === "reativar") run(() => sb.from("contratos").update({ status: "ativo" }).eq("id", cur.id), "Acesso liberado.");
  else if (t.dataset.a === "encerrar") { if (confirm(`Encerrar o contrato de ${cur.cliente}? O painel do cliente fica bloqueado.`)) run(() => sb.from("contratos").update({ status: "encerrado" }).eq("id", cur.id), "Contrato encerrado."); }
  else if (t.dataset.a === "sync") run(() => sb.rpc("contrato_ressincronizar", { cid: cur.id }), "Reenviado. Confira em alguns segundos.");
  else if (t.dataset.site) siteAcao(t.dataset.site);
  else if (t.dataset.a === "renovar") {
    const m = Number(form.renovar_meses), v = form.renovar_valor === "" ? null : Number(form.renovar_valor);
    if (!(m > 0)) { msg = "Informe os meses da renovação."; paneDraw(); return; }
    if (confirm(`Renovar ${cur.cliente} por mais ${m} meses${v != null ? " a " + brl(v) + "/mês" : ""}?`)) run(() => sb.rpc("renovar_contrato", { cid: cur.id, p_meses: m, p_mensalidade: v }), "Contrato renovado.");
  }
});
$("#ctClose").onclick = closePane; ov.onclick = closePane; $("#ctSave").onclick = save;
document.addEventListener("keydown", e => { if (e.key === "Escape" && pane.getAttribute("aria-hidden") === "false") closePane(); });

document.addEventListener("click", e => {
  if (!$("#contratos").contains(e.target)) return;
  const f = e.target.closest("[data-f]"); if (f && f.closest("#ctSeg")) { filtro = f.dataset.f; shell(); $("#ctQ").value = q; draw(); return; }
  if (e.target.id === "ctNew") { newForm(null); return; }
  const r = e.target.closest("[data-ct]"); if (r) openContrato(r.dataset.ct);
});
document.addEventListener("input", e => { if (e.target.id === "ctQ") { q = e.target.value; draw(); } });

if (window.crm) window.crm.openContrato = id => { if (!location.hash.startsWith("#contratos")) location.hash = "contratos"; openContrato(id); };

// "Fechar negócio" no lead (funil.js)
window.addEventListener("crm:fechar", async e => {
  const l = e.detail || {};
  if (l.contratoId && rows.some(c => c.id === l.contratoId)) { location.hash = "contratos"; openContrato(l.contratoId); return; }
  location.hash = "contratos";
  newForm(l);
});

// ---- navegação ----
function route() {
  const on = location.hash.startsWith("#contratos");
  $("#contratos").hidden = !on;
  if (on) draw();
}
window.addEventListener("hashchange", route);
route();

(async () => {
  try { await window.crmDbReady; } catch { }
  sb = window.crmSb || null;
  if (!sb) { loaded = true; err = "Sem conexão com o banco."; draw(); return; }
  await load();
  let t;
  sb.channel("rt-contratos")
    .on("postgres_changes", { event: "*", schema: "public", table: "contratos" }, () => { clearTimeout(t); t = setTimeout(load, 400); })
    .on("postgres_changes", { event: "*", schema: "public", table: "pagamentos" }, () => { clearTimeout(t); t = setTimeout(load, 400); })
    .on("postgres_changes", { event: "*", schema: "public", table: "avisos" }, () => { clearTimeout(t); t = setTimeout(load, 400); })
    .subscribe();
  setInterval(() => { if (!$("#contratos").hidden) load(); }, 60000); // status de sincronização e datas
})();
})();
