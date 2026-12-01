// Pedidos de revisão: fila da equipe e créditos dos clientes.
// Os pedidos nascem no painel do cliente (webcode-sites) e chegam aqui sozinhos (tabelas revisoes e creditos_clientes).
// Mudar status e conceder créditos chama funções do banco, que avisam o painel. Ver supabase/revisoes.sql.
(() => {
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = d => d ? new Date(d).toLocaleDateString("pt-BR") : "";
const fmtH = d => d ? new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
const ST = { novo: ["Novo", "rv-novo"], em_andamento: ["Em andamento", "rv-and"], entregue: ["Entregue", "rv-ok"], cancelado: ["Cancelado", "rv-off"] };
const FILTROS = [["abertos", "Abertos"], ["novo", "Novos"], ["em_andamento", "Em andamento"], ["entregue", "Entregues"], ["cancelado", "Cancelados"], ["todos", "Todos"]];
const MOTIVO = { compra: "Compra (pagou pelo WhatsApp)", cortesia: "Cortesia", ajuste: "Ajuste (pode ser negativo)" };
const TIPO = { cota: "Cota do mês", expirou: "Sobra expirou", compra: "Compra", cortesia: "Cortesia", ajuste: "Ajuste", pedido: "Pedido", estorno: "Devolvido" };
const PAINEL = "https://webcode-sites.vercel.app/painel";

let sb = null, pedidos = [], clientes = [], compras = [], envios = [], filtro = "abertos", fCli = "", q = "", loaded = false, err = "", msg = "", conceder = null, hist = null, rascunho = {};

const css = document.createElement("style");
css.textContent = `
#revisoes{padding:0 max(4vw,16px) 48px}
#revisoes[hidden]{display:none}
body.on-revisoes .bar,body.on-revisoes #status,body.on-revisoes #view,body.on-revisoes #runs,body.on-revisoes #kpis,body.on-revisoes header p{display:none}
.rv-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0 6px}
.rv-kpi{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.rv-kpi b{display:block;font:700 24px/1.1 "Red Hat Display",sans-serif}
.rv-kpi span{font-size:13px;color:var(--mute)}
.rv-kpi.hot b{color:var(--acc)}
.rv-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 0;position:sticky;top:0;z-index:5;background:var(--bg)}
.rv-bar #rvQ{flex:1 1 200px}
.rv-bar .seg button{min-height:36px;padding:6px 10px;font-size:14px}
.rv-grid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start}
@media(max-width:980px){.rv-grid{grid-template-columns:1fr}}
.rv-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:10px}
.rv-card.urg{border-left:4px solid var(--acc)}
.rv-card h3{font-size:16px;margin:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rv-card .m{font-size:13px;color:var(--mute);margin:2px 0 8px}
.rv-desc{white-space:pre-wrap;background:var(--bg);border-radius:10px;padding:10px 12px;margin:6px 0;overflow-wrap:anywhere}
.rv-anx{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
.rv-anx img{width:72px;height:72px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
.rv-act{display:grid;grid-template-columns:180px minmax(0,1fr) auto;gap:8px;align-items:start;margin-top:8px}
@media(max-width:600px){.rv-act{grid-template-columns:1fr}}
.rv-act textarea{min-height:40px;resize:vertical;width:100%;box-sizing:border-box}
.rv-pill{border-radius:999px;padding:1px 9px;font-size:13px;white-space:nowrap;border:1px solid var(--line);display:inline-block;font-weight:500}
.rv-novo{background:#1d5fd6;border-color:#1d5fd6;color:#fff}
.rv-and{background:var(--warn);border-color:var(--warn);color:#111}
.rv-ok{color:var(--ok);border-color:var(--ok)}
.rv-off{color:var(--mute)}
.rv-urg{background:var(--acc);border-color:var(--acc);color:#fff}
.rv-pend{font-size:12px;color:var(--warn)}
.rv-side h2{font-size:18px;margin:6px 0 10px}
.rv-cli{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:8px}
.rv-cli .top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.rv-cli .tot{font:700 22px/1 "Red Hat Display",sans-serif}
.rv-cli .m{font-size:13px;color:var(--mute)}
.rv-cli .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.rv-cli .row button{min-height:34px;padding:4px 10px;font-size:14px}
.rv-form{display:grid;grid-template-columns:90px minmax(0,1fr);gap:6px;margin-top:8px}
.rv-form .w{grid-column:1/-1}
.rv-hist{list-style:none;margin:8px 0 0;padding:0;font-size:13px;max-height:240px;overflow:auto}
.rv-hist li{display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid var(--line)}
.rv-hist li span{color:var(--mute)}
.rv-warn{background:light-dark(#fff4e0,#3a2a00);border-radius:10px;padding:10px 12px;font-size:14px;margin:10px 0}
.rv-msg{font-size:14px;color:var(--ok);min-height:20px}
`;
document.head.appendChild(css);

// Aba no topo e área da tela (sem mexer no HTML dos leads)
const nav = $(".topnav");
if (nav && !nav.querySelector('[data-v="revisoes"]')) {
  const a = document.createElement("a");
  a.href = "#revisoes"; a.dataset.v = "revisoes"; a.textContent = "Revisões";
  const bib = nav.querySelector('[data-v="biblia"]');
  nav.insertBefore(a, bib || null);
}
const main = document.createElement("main");
main.id = "revisoes"; main.hidden = true; main.setAttribute("aria-label", "Pedidos de revisão");
(document.getElementById("biblia") || document.body.lastElementChild).after(main);

// ---- dados ----
async function load() {
  if (!sb) return;
  const [p, c, e, cp] = await Promise.all([
    sb.from("revisoes").select("*").order("criado_em", { ascending: false }).limit(500),
    sb.from("creditos_clientes").select("*").order("nome"),
    sb.rpc("revisoes_envios_status"),
    sb.from("creditos_compras").select("*").order("criado_em", { ascending: false }).limit(200) // existe depois de creditos-asaas.sql
  ]);
  err = p.error?.message || c.error?.message || "";
  pedidos = p.data || []; clientes = c.data || []; envios = e.data || []; compras = cp.error ? [] : cp.data || [];
  loaded = true; badge();
  const a = document.activeElement;
  if (a && main.contains(a) && /^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName) && a.id !== "rvQ") return; // não redesenha no meio de uma edição
  draw();
}

function badge() {
  const a = nav?.querySelector('[data-v="revisoes"]');
  if (!a) return;
  const n = pedidos.filter(p => p.status === "novo").length;
  a.textContent = n ? `Revisões (${n})` : "Revisões";
}

async function rpc(fn, args, ok) {
  msg = "";
  const { error } = await sb.rpc(fn, args);
  if (error) { alert("Não deu certo: " + error.message); return false; }
  msg = ok; await load(); setTimeout(load, 2500); // a confirmação do painel chega em ~1 s
  return true;
}

// ---- tela ----
function lista() {
  const t = q.trim().toLowerCase();
  return pedidos.filter(p =>
    (filtro === "todos" || (filtro === "abertos" ? ["novo", "em_andamento"].includes(p.status) : p.status === filtro)) &&
    (!fCli || p.cliente_slug === fCli) &&
    (!t || [p.titulo, p.descricao, p.cliente_nome, p.cliente_slug, "#" + p.numero].join(" ").toLowerCase().includes(t))
  ).sort((a, b) => {
    const pa = ["novo", "em_andamento"].includes(a.status), pb = ["novo", "em_andamento"].includes(b.status);
    if (pa && pb && a.prioridade !== b.prioridade) return a.prioridade === "urgente" ? -1 : 1;
    return pa && pb ? String(a.criado_em).localeCompare(String(b.criado_em)) : String(b.criado_em).localeCompare(String(a.criado_em));
  });
}

function cardPedido(p) {
  const [lbl, cls] = ST[p.status] || [p.status, ""];
  const r = rascunho[p.id] || {};
  return `<article class="rv-card ${p.prioridade === "urgente" ? "urg" : ""}" data-id="${esc(p.id)}">
    <h3>#${esc(p.numero)} · ${esc(p.titulo)} <span class="rv-pill ${cls}">${lbl}</span>${p.prioridade === "urgente" ? '<span class="rv-pill rv-urg">Urgente</span>' : ""}${p.pendente ? '<span class="rv-pend">enviando ao painel…</span>' : ""}</h3>
    <div class="m"><b>${esc(p.cliente_nome || p.cliente_slug)}</b> · ${fmtH(p.criado_em)} · ${esc(p.autor || "")} · ${esc(p.creditos)} crédito${p.creditos == 1 ? "" : "s"}${p.entregue_em ? " · entregue " + fmt(p.entregue_em) : ""}</div>
    <div class="rv-desc">${esc(p.descricao)}</div>
    ${p.anexos?.length ? `<div class="rv-anx">${p.anexos.map(a => `<a href="${esc(a)}" target="_blank" rel="noopener"><img src="${esc(a)}" alt="Anexo do pedido" loading="lazy"></a>`).join("")}</div>` : ""}
    <div class="rv-act">
      <select data-f="status" aria-label="Situação do pedido #${esc(p.numero)}">${Object.entries(ST).map(([k, [l]]) => `<option value="${k}" ${(r.status ?? p.status) === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <textarea data-f="resposta" rows="1" placeholder="Resposta que o cliente vê no painel (opcional)" aria-label="Resposta ao cliente">${esc(r.resposta ?? p.resposta ?? "")}</textarea>
      <button class="pri" data-a="salvar">Salvar</button>
    </div>
  </article>`;
}

function cardCliente(c) {
  const total = Math.max(0, c.mensal) + c.extra;
  const abertos = pedidos.filter(p => p.cliente_slug === c.slug && ["novo", "em_andamento"].includes(p.status)).length;
  const f = conceder === c.slug;
  return `<div class="rv-cli" data-slug="${esc(c.slug)}">
    <div class="top"><b>${esc(c.nome || c.slug)}</b><span class="tot">${total}</span></div>
    <div class="m">${c.cota ? `${Math.max(0, c.mensal)} de ${c.cota} da cota (renova ${fmt(c.renova_em + "T12:00")})` : "sem cota mensal (sem contrato ativo)"} · ${c.extra} extra${Math.abs(c.extra) === 1 ? "" : "s"}${abertos ? ` · ${abertos} aberto${abertos === 1 ? "" : "s"}` : ""}${c.pendente ? ' · <span class="rv-pend">enviando…</span>' : ""}</div>
    <div class="row"><button data-a="conceder">${f ? "Fechar" : "Conceder créditos"}</button><button data-a="hist">${hist === c.slug ? "Esconder histórico" : "Histórico"}</button><button data-a="filtrar">Ver pedidos</button><a class="rv-pill" style="align-self:center" href="${PAINEL}" target="_blank" rel="noopener">Painel</a></div>
    ${f ? `<div class="rv-form">
      <label for="rvQtd">Créditos</label><input id="rvQtd" type="number" min="-100" max="100" step="1" value="1">
      <label for="rvMot">Motivo</label><select id="rvMot">${Object.entries(MOTIVO).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <input class="w" id="rvObs" placeholder="Observação (ex.: Pix de 01/12, pacote de 5)">
      <button class="pri w" data-a="confirmar">Conceder</button>
    </div>` : ""}
    ${compraLinhas(c.slug)}
    ${hist === c.slug ? `<ul class="rv-hist">${(c.movs || []).map(m => `<li><span>${fmt(m.criado_em)} · ${m.tipo === "pedido" && m.obs ? esc(m.obs) : esc(TIPO[m.tipo] || m.tipo) + (m.obs && m.tipo !== "cota" ? " · " + esc(m.obs) : "")}${m.autor ? " · " + esc(m.autor) : ""}</span><b>${m.qtd > 0 ? "+" : ""}${esc(m.qtd)}</b></li>`).join("") || "<li><span>Sem movimentações.</span></li>"}</ul>` : ""}
  </div>`;
}

const COMPRA = { gerando: "gerando cobrança", aguardando: "aguardando pagamento", pago: "pago", erro: "erro", cancelado: "cancelada" };
function compraLinhas(slug) {
  const ls = compras.filter(x => x.cliente_slug === slug && (x.status !== "cancelado")).slice(0, 4);
  if (!ls.length) return "";
  return `<ul class="rv-hist">${ls.map(x => `<li><span>${fmt(x.criado_em)} · compra de ${esc(x.qtd)} · R$ ${esc(Number(x.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 }))} · <b class="${x.status === "pago" ? "" : "rv-pend"}">${esc(COMPRA[x.status] || x.status)}</b>${x.status === "erro" && x.erro ? " (" + esc(x.erro === "sem_cadastro" ? "contrato sem CPF/CNPJ ou cliente no Asaas" : x.erro) + ")" : ""}</span>${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener" style="white-space:nowrap">cobrança</a>` : ""}</li>`).join("")}</ul>`;
}

function draw() {
  if (main.hidden) return;
  if (!sb) { main.innerHTML = `<p class="rv-warn">Conectando ao banco…</p>`; return; }
  const ab = pedidos.filter(p => ["novo", "em_andamento"].includes(p.status));
  const d30 = Date.now() - 30 * 864e5;
  const falhas = envios.filter(e => e.status_code && e.status_code >= 300 || /"ok": ?false/.test(e.resposta || ""));
  const ls = lista();
  const focus = document.activeElement?.id;
  main.innerHTML = `
    <div class="rv-kpis">
      <div class="rv-kpi ${pedidos.some(p => p.status === "novo") ? "hot" : ""}"><b>${pedidos.filter(p => p.status === "novo").length}</b><span>novos na fila</span></div>
      <div class="rv-kpi"><b>${pedidos.filter(p => p.status === "em_andamento").length}</b><span>em andamento</span></div>
      <div class="rv-kpi ${ab.some(p => p.prioridade === "urgente") ? "hot" : ""}"><b>${ab.filter(p => p.prioridade === "urgente").length}</b><span>urgentes abertos</span></div>
      <div class="rv-kpi"><b>${pedidos.filter(p => p.status === "entregue" && new Date(p.entregue_em) > d30).length}</b><span>entregues em 30 dias</span></div>
    </div>
    ${err ? `<div class="rv-warn">Erro ao carregar: ${esc(err)}</div>` : ""}
    ${falhas.length ? `<div class="rv-warn">O painel recusou ${falhas.length} envio${falhas.length === 1 ? "" : "s"} recente${falhas.length === 1 ? "" : "s"}: ${esc(falhas[0].resposta || falhas[0].status_code)}</div>` : ""}
    <div class="rv-bar">
      <input id="rvQ" type="search" placeholder="Buscar pedido, cliente ou #número" value="${esc(q)}" aria-label="Buscar pedidos">
      <select id="rvCli" aria-label="Cliente"><option value="">Todos os clientes</option>${clientes.map(c => `<option value="${esc(c.slug)}" ${fCli === c.slug ? "selected" : ""}>${esc(c.nome || c.slug)}</option>`).join("")}</select>
      <div class="seg" role="group" aria-label="Situação">${FILTROS.map(([k, l]) => `<button data-filtro="${k}" aria-pressed="${filtro === k}">${l}</button>`).join("")}</div>
      <button id="rvSync" title="Pede ao painel para reenviar saldos e pedidos">Sincronizar</button>
    </div>
    <div class="rv-msg">${esc(msg)}</div>
    <div class="rv-grid">
      <section aria-label="Fila de pedidos">${!loaded ? "<p>Carregando…</p>" : ls.length ? ls.map(cardPedido).join("") : `<div class="empty" style="margin:0">Nenhum pedido ${filtro === "abertos" ? "aberto" : "aqui"}. Os pedidos chegam sozinhos quando o cliente usa <b>Pedir revisão</b> no painel.</div>`}</section>
      <aside class="rv-side" aria-label="Créditos por cliente"><h2>Créditos por cliente</h2>
        ${clientes.length ? clientes.map(cardCliente).join("") : `<p class="m">Nenhum cliente ainda. Clique em Sincronizar.</p>`}
        <p class="m" style="font-size:13px;color:var(--mute)">Cota mensal só para quem tem contrato ativo. Compras pelo painel entram sozinhas quando o Asaas confirma. Compra pelo WhatsApp: confirme o pagamento e conceda aqui com o motivo "Compra".</p>
      </aside>
    </div>`;
  if (focus) document.getElementById(focus)?.focus();
}

main.addEventListener("input", e => {
  if (e.target.id === "rvQ") { q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $("#rvQ"); i?.focus(); i?.setSelectionRange(pos, pos); return; }
  const card = e.target.closest(".rv-card");
  if (card && e.target.dataset.f) (rascunho[card.dataset.id] ||= {})[e.target.dataset.f] = e.target.value;
});
main.addEventListener("change", e => {
  if (e.target.id === "rvCli") { fCli = e.target.value; draw(); return; }
  const card = e.target.closest(".rv-card");
  if (card && e.target.dataset.f) (rascunho[card.dataset.id] ||= {})[e.target.dataset.f] = e.target.value;
});
main.addEventListener("click", async e => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.filtro) { filtro = b.dataset.filtro; draw(); return; }
  if (b.id === "rvSync") { b.disabled = true; await rpc("revisoes_sincronizar", {}, "Pedido de sincronização enviado."); return; }
  const card = b.closest(".rv-card");
  if (card && b.dataset.a === "salvar") {
    const p = pedidos.find(x => x.id === card.dataset.id); if (!p) return;
    const r = rascunho[p.id] || {};
    const status = r.status ?? p.status;
    if (status === "cancelado" && p.status !== "cancelado" && !confirm(`Cancelar o pedido #${p.numero}? Os ${p.creditos} crédito(s) voltam para o cliente.`)) return;
    if (p.status === "cancelado" && status !== "cancelado" && !confirm(`Reabrir o pedido #${p.numero}? Ele volta a cobrar ${p.creditos} crédito(s) dos extras.`)) return;
    b.disabled = true;
    const resposta = r.resposta !== undefined && r.resposta !== (p.resposta ?? "") ? r.resposta : null;
    if (await rpc("revisao_mudar", { p_id: p.id, p_status: status, p_resposta: resposta }, `Pedido #${p.numero} atualizado.`)) delete rascunho[p.id];
    else b.disabled = false;
    return;
  }
  const cli = b.closest(".rv-cli");
  if (!cli) return;
  const slug = cli.dataset.slug;
  if (b.dataset.a === "conceder") { conceder = conceder === slug ? null : slug; draw(); $("#rvQtd")?.focus(); }
  if (b.dataset.a === "hist") { hist = hist === slug ? null : slug; draw(); }
  if (b.dataset.a === "filtrar") { fCli = slug; filtro = "todos"; draw(); }
  if (b.dataset.a === "confirmar") {
    const qtd = parseInt($("#rvQtd").value, 10), motivo = $("#rvMot").value, obs = $("#rvObs").value.trim() || null;
    if (!qtd) { alert("Informe a quantidade de créditos."); return; }
    if (qtd < 0 && motivo !== "ajuste") { alert('Para tirar créditos, use o motivo "Ajuste".'); return; }
    b.disabled = true;
    if (await rpc("creditos_conceder", { p_slug: slug, p_qtd: qtd, p_motivo: motivo, p_obs: obs }, `${qtd > 0 ? "+" : ""}${qtd} crédito(s) para ${slug}.`)) conceder = null;
    draw();
  }
});

// ---- navegação ----
function route() {
  const on = location.hash.startsWith("#revisoes");
  document.body.classList.toggle("on-revisoes", on);
  main.hidden = !on;
  if (on) {
    document.querySelectorAll(".topnav a").forEach(a => a.setAttribute("aria-current", a.dataset.v === "revisoes" ? "page" : "false"));
    document.title = "Revisões · CRM WebCode";
    draw();
  }
}
window.addEventListener("hashchange", route);
route();

(async () => {
  try { await window.crmDbReady; } catch { /* sem banco */ }
  sb = window.crmSb || null;
  if (!sb) { draw(); return; }
  await load();
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(load, 400); };
  sb.channel("rt-revisoes")
    .on("postgres_changes", { event: "*", schema: "public", table: "revisoes" }, again)
    .on("postgres_changes", { event: "*", schema: "public", table: "creditos_clientes" }, again)
    .on("postgres_changes", { event: "*", schema: "public", table: "creditos_compras" }, again)
    .subscribe();
})();
})();
