// Início: a agenda do dia (o que está atrasado ou vence hoje, em todas as áreas) e os números do mês.
// Só lê: cada item leva para a tela onde a coisa se resolve.
(() => {
const { esc, today, addDays, brl, brl0, fmtCurto, quando, mesNome, waLink } = window.crm;
const $ = s => document.querySelector(s);
const root = $("#inicio");
let contratos = [], revisoes = [], loaded = false, quem = "eu";

const css = document.createElement("style");
css.textContent = `
#inicio{padding-bottom:48px}
.in-cols{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(300px,1fr);gap:16px;align-items:start;margin-top:8px}
@media(max-width:1020px){.in-cols{grid-template-columns:1fr}}
.agenda{list-style:none;margin:0;padding:0}
.agenda li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}
.agenda li:last-child{border-bottom:0}
.agenda .k{font-size:12px;font-weight:600;border-radius:6px;padding:2px 8px;white-space:nowrap;background:var(--sunk);color:var(--mute);min-width:84px;text-align:center}
.agenda .k.late{background:var(--acc-soft);color:var(--acc-ink)}
.agenda .k.info{background:var(--info-soft);color:var(--info)}
.agenda .k.warn{background:var(--warn-soft);color:var(--warn)}
.agenda .t{font-weight:500;line-height:1.35}
.agenda .t small{display:block;font-weight:400;color:var(--mute);font-size:13px}
.agenda .a{display:flex;gap:6px;align-items:center}
.agenda .a .btn,.agenda .a button{min-height:32px;padding:3px 10px;font-size:13px}
.in-side{display:grid;gap:16px}
.in-prox{font-size:14px;margin:14px 0 2px;color:var(--mute)}
.in-h{display:flex;gap:8px;align-items:center}.in-h .seg button{min-height:32px;padding:3px 10px;font:500 13px "Red Hat Text",sans-serif}
.money{display:grid;grid-template-columns:1fr 1fr;gap:0;margin:-4px -2px 0}
.money div{padding:8px 2px}
.money b{display:block;font-size:1.3rem;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.money span{font-size:13px;color:var(--mute)}
.money .neg b{color:var(--acc-ink)}
.mini{list-style:none;margin:0;padding:0}
.mini li{padding:7px 0;border-bottom:1px solid var(--line);font-size:14px}
.mini li:last-child{border-bottom:0}
.mini .row{display:flex;justify-content:space-between;gap:8px}
.mini .row b{font-variant-numeric:tabular-nums;white-space:nowrap}
.mini em{display:block;height:6px;border-radius:3px;background:var(--sunk);margin-top:5px;overflow:hidden}
.mini em i{display:block;height:100%;border-radius:3px;background:light-dark(#0b1f4b,#5b8ef0)}
.mini em i.ok{background:var(--ok)}
.feito{display:flex;gap:12px;align-items:center;padding:6px 0;color:var(--mute)}
.feito svg{flex:none;width:28px;height:28px;stroke:var(--ok);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
@media(max-width:600px){.agenda li{grid-template-columns:minmax(0,1fr);gap:6px}.agenda .k{justify-self:start;min-width:0}}
`;
document.head.appendChild(css);

function saudacao() {
  const h = new Date().getHours(), n = crm.primeiro(crm.me?.nome);
  const d = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  return `${h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite"}${n ? ", " + n : ""}. Hoje é ${d}.`;
}

function agenda() {
  const t = today(), em7 = addDays(t, 7), me = crm.me, it = [];
  const mine = x => quem === "todos" || !me?.id || x.responsavel === me.id || (!x.responsavel && x.criado_por === me.id);
  const tks = (crm.tarefas?.() || []).filter(x => !x.feito_em && x.vence_em && x.vence_em <= t && mine(x));
  for (const x of tks.slice(0, 12)) {
    const l = x.lead_id && crm.leads.find(l => l.id === x.lead_id);
    const quemFaz = quem === "todos" && x.responsavel ? crm.primeiro(crm.nomeDe(x.responsavel)) + " · " : "";
    it.push({ o: x.vence_em < t ? 0 : 2, k: x.vence_em < t ? "Atrasada" : "Tarefa", c: x.vence_em < t ? "late" : "", t: x.titulo, s: quemFaz + (l ? l.name + " · " : "") + (x.vence_em < t ? "venceu " : "") + quando(x.vence_em) + (x.prioridade === "alta" ? " · prioridade alta" : ""), a: `<button class="pri" data-done="${esc(x.id)}">Concluir</button>${l ? `<button data-lead="${esc(l.id)}">Lead</button>` : ""}` });
  }
  if (tks.length > 12) it.push({ o: 2.5, k: "Tarefas", c: "info", t: `Mais ${tks.length - 12} tarefas para hoje ou atrasadas`, s: "", a: `<button data-go="tarefas">Ver todas</button>` });
  const follow = crm.tarefasV2 ? [] : crm.leads.filter(l => l.nextStepDate && l.nextStepDate <= t && !["Fechado", "Perdido", "Sem resposta"].includes(l.stage) && l.priority !== "Descartar" && (quem === "todos" || (l.nextStepResp || l.resp || me?.nome) === me?.nome))
    .sort((a, b) => (a.priority || "Z").localeCompare(b.priority || "Z") || String(a.nextStepDate).localeCompare(String(b.nextStepDate)));
  if (follow.length > 5) it.push({ o: 3.5, k: "Funil", c: "info", t: `Mais ${follow.length - 5} próximos passos vencidos no funil`, s: "Os cartões com data vencida aparecem primeiro em cada coluna.", a: `<button data-go="funil">Ver funil</button>` });
  for (const l of follow.slice(0, 5))
    it.push({ o: l.nextStepDate < t ? 1 : 3, k: "Funil", c: l.nextStepDate < t ? "late" : "info", t: `${l.nextStep || "Próximo passo"} · ${l.name}`, s: `${l.stage || "Coletado"} · ${quando(l.nextStepDate)}`, a: `${l.whatsapp ? `<a class="btn" href="${esc(waLink(l.whatsapp))}" target="_blank" rel="noopener">WhatsApp</a>` : ""}<button data-lead="${esc(l.id)}">Abrir</button>` });
  for (const c of contratos.filter(c => c.situacao === "em_atraso")) {
    const first = crm.primeiro(c.responsavel || c.cliente);
    const msg = `Oi, ${first}! Tudo bem? Aqui é da WebCode 😊 Passando para lembrar da mensalidade do site de ${brl(c.proximo_valor ?? c.mensalidade)} que venceu em ${fmtCurto(c.proximo_vencimento)}. Qualquer dúvida é só chamar!`;
    it.push({ o: 0, k: "Cobrança", c: "late", t: `${c.cliente}: ${brl(c.valor_atrasado)} em atraso`, s: `${c.parcelas_atrasadas} ${c.parcelas_atrasadas === 1 ? "parcela" : "parcelas"} · há ${c.dias_atraso} dias`, a: `${c.whatsapp ? `<a class="btn wa" href="${esc(waLink(c.whatsapp, msg))}" target="_blank" rel="noopener">Cobrar</a>` : ""}<button data-ct="${esc(c.id)}">Contrato</button>` });
  }
  for (const c of contratos.filter(c => c.situacao === "ativo" && c.proximo_vencimento && c.proximo_vencimento >= t && c.proximo_vencimento <= addDays(t, 3)))
    it.push({ o: 4, k: "Vence", c: "warn", t: `Mensalidade de ${c.cliente} · ${brl(c.proximo_valor ?? c.mensalidade)}`, s: quando(c.proximo_vencimento), a: `<button data-ct="${esc(c.id)}">Contrato</button>` });
  for (const c of contratos.filter(c => c.status !== "encerrado" && c.dias_restantes != null && c.dias_restantes >= 0 && c.dias_restantes <= 30))
    it.push({ o: 5, k: "Renovação", c: "warn", t: `Renovar ${c.cliente}`, s: `contrato acaba ${quando(c.fim)} (${c.dias_restantes} dias)`, a: `<button data-ct="${esc(c.id)}">Contrato</button>` });
  const novas = revisoes.filter(r => r.status === "novo");
  for (const r of novas.slice(0, 4))
    it.push({ o: r.prioridade === "urgente" ? 1 : 4, k: r.prioridade === "urgente" ? "Urgente" : "Revisão", c: r.prioridade === "urgente" ? "late" : "info", t: `#${r.numero} ${r.titulo}`, s: `${r.cliente_nome || r.cliente_slug} · pedido ${quando(String(r.criado_em).slice(0, 10))}`, a: `<button data-go="revisoes">Abrir</button>` });
  if (novas.length > 4) it.push({ o: 4, k: "Revisão", c: "info", t: `Mais ${novas.length - 4} pedidos de revisão novos`, s: "", a: `<button data-go="revisoes">Ver fila</button>` });
  const aEsperando = crm.leads.filter(l => l.priority === "A" && ["Coletado", "Site gerado"].includes(l.stage || "Coletado") && (crm.tarefasV2 ? !crm.proximaTarefa?.(l.id)?.vence_em : !l.nextStepDate));
  if (aEsperando.length) it.push({ o: 6, k: "Prospecção", c: "", t: `${aEsperando.length} ${aEsperando.length === 1 ? "lead A esperando" : "leads A esperando"} o primeiro contato`, s: aEsperando.slice(0, 3).map(l => l.name).join(", ") + (aEsperando.length > 3 ? "…" : ""), a: `<button data-go="funil">Ver funil</button>` });
  return it.sort((a, b) => a.o - b.o);
}

function proximas() {
  const t = today(), me = crm.me;
  return (crm.tarefas?.() || []).filter(x => !x.feito_em && x.vence_em && x.vence_em > t && (quem === "todos" || !me?.id || x.responsavel === me.id || (!x.responsavel && x.criado_por === me.id)))
    .sort((a, b) => a.vence_em.localeCompare(b.vence_em)).slice(0, 5);
}
function draw() {
  if (root.hidden) return;
  $("#pgS").textContent = saudacao();
  const it = agenda(), mes = today().slice(0, 7);
  const fin = crm.financas ? crm.financas.resumo(mes) : null;
  const mrr = contratos.filter(c => c.situacao === "ativo" || c.situacao === "em_atraso").reduce((s, c) => s + Number(c.mensalidade || 0), 0);
  const ativos = contratos.filter(c => c.situacao === "ativo" || c.situacao === "em_atraso").length;
  const metas = crm.metas?.() || [];
  const act = crm.leads.filter(l => l.priority !== "Descartar"), idx = s => ["Coletado", "Site gerado", "Abordado", "Respondeu", "Viu o site", "Reunião marcada", "Proposta enviada", "Fechado"].indexOf(s);
  const funil = [["Leads ativos", act.length], ["Abordados", act.filter(l => idx(l.stage) >= 2).length], ["Responderam", act.filter(l => idx(l.stage) >= 3).length], ["Reuniões", act.filter(l => idx(l.stage) >= 5).length], ["Fechados", act.filter(l => l.stage === "Fechado").length]];
  const fmax = Math.max(1, funil[0][1]);
  root.innerHTML = `<div class="in-cols">
    <section class="panel" aria-label="Para hoje">
      <h2>Para hoje <span class="in-h"><span class="seg" role="group" aria-label="De quem"><button class="sm" data-quem="eu" aria-pressed="${quem === "eu"}">Minhas</button><button class="sm" data-quem="todos" aria-pressed="${quem === "todos"}">Equipe</button></span><button class="sm" data-nova>Nova tarefa</button></span></h2>
      ${!loaded ? `<div class="skel"></div><div class="skel" style="width:80%"></div><div class="skel" style="width:60%"></div>` : it.length ? `<ul class="agenda">${it.map(x => `<li><span class="k ${x.c}">${esc(x.k)}</span><div class="t">${esc(x.t)}${x.s ? `<small>${esc(x.s)}</small>` : ""}</div><div class="a">${x.a}</div></li>`).join("")}</ul>` : `<div class="feito"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M8 12.5l3 3 5-6"/></svg><div>Nada atrasado nem vencendo hoje${quem === "eu" ? " para você" : ""}.</div></div>${proximas().length ? `<h3 class="in-prox">Próximos dias</h3><ul class="agenda">${proximas().map(x => `<li><span class="k">${esc(quando(x.vence_em))}</span><div class="t">${esc(x.titulo)}<small>${esc([quem === "todos" ? crm.primeiro(crm.nomeDe(x.responsavel)) : "", crm.leads.find(l => l.id === x.lead_id)?.name || ""].filter(Boolean).join(" · "))}</small></div><div class="a"><button data-go="tarefas">Abrir</button></div></li>`).join("")}</ul>` : `<p class="note">Bom momento para abordar novos leads ou planejar a semana em <a href="#tarefas">Tarefas</a>.</p>`}`}
    </section>
    <div class="in-side">
      <section class="panel" aria-label="Dinheiro do mês">
        <h2><span>${esc(mesNome(mes).replace(/^./, c => c.toUpperCase()))}</span> <a href="#financeiro">Financeiro</a></h2>
        <div class="money">
          <div><b>${brl0(mrr)}</b><span>Receita recorrente (${ativos} ${ativos === 1 ? "contrato" : "contratos"})</span></div>
          <div class="${fin && fin.res < 0 ? "neg" : ""}"><b>${fin ? brl0(fin.res) : "–"}</b><span>Resultado do mês</span></div>
          <div><b>${fin ? brl0(fin.pagoIn) : "–"}</b><span>Entrou</span></div>
          <div><b>${fin ? brl0(fin.pagoOut) : "–"}</b><span>Saiu</span></div>
          <div><b>${fin ? brl0(fin.abIn) : "–"}</b><span>Falta receber</span></div>
          <div><b>${fin ? brl0(fin.abOut) : "–"}</b><span>Falta pagar</span></div>
        </div>
      </section>
      <section class="panel" aria-label="Metas em andamento">
        <h2>Metas <a href="#metas">${metas.length ? "Ver todas" : "Criar meta"}</a></h2>
        ${metas.length ? `<ul class="mini">${metas.map(m => `<li><div class="row"><span>${esc(m.titulo)}</span><b>${esc(m.indicador === "receita" ? brl0(m.valor) : m.valor)} / ${esc(m.indicador === "receita" ? brl0(m.alvo) : m.alvo)}</b></div><em><i class="${m.valor >= m.alvo ? "ok" : ""}" style="width:${Math.min(100, m.valor / m.alvo * 100).toFixed(1)}%"></i></em><span class="note">${esc(m.sit[0])}</span></li>`).join("")}</ul>` : `<p class="note">Nenhuma meta valendo agora. Defina as metas da quinzena (abordagens, reuniões, contratos) e acompanhe aqui.</p>`}
      </section>
      <section class="panel" aria-label="Funil de vendas">
        <h2>Funil <a href="#funil">Abrir funil</a></h2>
        <ul class="mini">${funil.map(([l, v]) => `<li><div class="row"><span>${l}</span><b>${v}</b></div><em><i style="width:${(v / fmax * 100).toFixed(1)}%"></i></em></li>`).join("")}</ul>
      </section>
    </div>
  </div>`;
}

async function load() {
  const sb = window.crmSb; if (!sb) return;
  const [c, r] = await Promise.all([
    sb.from("contratos_resumo").select("*"),
    sb.from("revisoes").select("id,numero,titulo,status,prioridade,cliente_nome,cliente_slug,criado_em").in("status", ["novo", "em_andamento"]).order("criado_em")
  ]);
  contratos = c.data || []; revisoes = r.data || []; loaded = true;
  draw();
}

root.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.go) location.hash = b.dataset.go;
  else if (b.dataset.lead) crm.openLead?.(b.dataset.lead);
  else if (b.dataset.ct) crm.openContrato?.(b.dataset.ct);
  else if (b.hasAttribute("data-nova")) crm.novaTarefa?.({});
  else if (b.dataset.quem) { quem = b.dataset.quem; draw(); }
  else if (b.dataset.done) { b.disabled = true; crm.statusTarefa?.(b.dataset.done, "feito"); }
});
window.addEventListener("crm:view", e => { if (e.detail === "inicio") { draw(); load(); } });
for (const ev of ["crm:leads", "crm:tarefas", "crm:financas", "crm:metas", "crm:equipe"]) window.addEventListener(ev, () => { if (crm.view === "inicio") draw(); });
(async () => {
  try { await window.crmDbReady; } catch { }
  if (!window.crmSb) { loaded = true; draw(); return; }
  await load();
  let t;
  window.crmSb.channel("rt-inicio")
    .on("postgres_changes", { event: "*", schema: "public", table: "contratos" }, () => { clearTimeout(t); t = setTimeout(load, 500); })
    .on("postgres_changes", { event: "*", schema: "public", table: "revisoes" }, () => { clearTimeout(t); t = setTimeout(load, 500); })
    .subscribe();
})();
draw();
})();
