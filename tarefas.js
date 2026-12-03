// Tarefas: uma lista só para a equipe. Cada tarefa tem responsável, prazo, status e o projeto (lead ou cliente) a que pertence.
// Tabela "tarefas" (supabase/gestao.sql + supabase/tarefas-v2.sql). O "próximo passo" que os agentes gravam no lead
// vira tarefa sozinho pelo gatilho do tarefas-v2.sql (origem = 'passo:<lead>').
(() => {
const { esc, today, addDays, fmtCurto, quando } = window.crm;
const $ = s => document.querySelector(s);
const root = $("#tarefas");
const STATUS = { a_fazer: "A fazer", fazendo: "Fazendo", feito: "Feito" };
const CLOSED = ["Fechado", "Perdido", "Sem resposta"];
let rows = [], contratos = [], loaded = false, semTabela = false, semV2 = false, err = "";
let quem = "eu", grupo = "prazo", proj = "", busca = "", verFeitas = false, aberta = null, prefill = null, busy = false, abertos = { "Sem prazo": false };

const css = document.createElement("style");
css.textContent = `
#tarefas{padding-bottom:48px}
.tk-add{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:12px;margin:4px 0 14px;box-shadow:var(--shadow)}
.tk-add .l1{display:flex;gap:8px}
.tk-add .l1 input{flex:1;font-size:16px;min-height:44px}
.tk-add .l1 button{min-height:44px}
.tk-add .l2{display:flex;flex-wrap:wrap;gap:8px 14px;margin-top:10px;align-items:center}
.tk-add .l2 label{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--mute);font-weight:500}
.tk-add .l2 select,.tk-add .l2 input{min-height:34px;padding:4px 8px;font-size:14px}
.tk-add .l2 input[list]{width:230px}
.tk-add input[type=checkbox]{min-height:0;width:18px;height:18px;accent-color:var(--acc)}
.tk-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 4px}
.tk-bar select{min-height:38px;max-width:220px}
.tk-bar input[type=search]{flex:1 1 180px;min-height:38px}
.tk-bar .chk{display:flex;align-items:center;gap:6px;font-size:14px;color:var(--mute)}
.tk-bar .chk input{min-height:0;width:18px;height:18px;accent-color:var(--acc)}
.tk-sum{display:flex;gap:16px;flex-wrap:wrap;font-size:14px;color:var(--mute);margin:10px 0 2px}
.tk-sum b{color:var(--ink);font-variant-numeric:tabular-nums}
.tk-sum .late b{color:var(--acc-ink)}
.tk-grp{margin:20px 0 8px;font-size:15px;font-weight:700;display:flex;gap:8px;align-items:center}
.tk-grp span{color:var(--mute);font-weight:500;font-variant-numeric:tabular-nums}
.tk-grp.late{color:var(--acc-ink)}
.tk-grp button{margin-left:auto}
.tk-grp .av{width:26px;height:26px;font-size:12px;color:#fff}
.tk-list{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);overflow:hidden}
.tk{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:4px 12px;align-items:start;padding:11px 14px;border-bottom:1px solid var(--line)}
.tk:last-child{border-bottom:0}
.tk:hover{background:light-dark(#fafbfd,#111b38)}
.tk input[type=checkbox]{width:20px;height:20px;min-height:0;margin:2px 0 0;accent-color:var(--ok);cursor:pointer}
.tk .t{cursor:pointer;background:none;border:0;padding:0;min-height:0;text-align:left;display:block;width:100%;font-weight:600;line-height:1.35;color:var(--ink)}
.tk .t:hover{color:var(--acc-ink)}
.tk .m{display:flex;gap:6px;flex-wrap:wrap;margin-top:5px;font-size:13px;color:var(--mute);align-items:center}
.chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:999px;padding:1px 9px 1px 3px;font-size:13px;background:var(--panel);color:var(--ink);min-height:0;font-weight:500;line-height:1.5}
.chip.proj{padding-left:9px;cursor:pointer;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:inline-block}
.chip.proj:hover{border-color:var(--mute)}
.chip.proj small{color:var(--mute);font-size:12px}
.chip.none{color:var(--mute);border-style:dashed;padding-left:9px}
.av{flex:none;display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;font-size:11px;font-weight:700;color:#fff;background:#56627f}
.av.c0{background:#0b1f4b}.av.c1{background:#d40f58}.av.c2{background:#0a7a4b}.av.c3{background:#8a5800}.av.c4{background:#1d5fd6}
.tk.done .t{text-decoration:line-through;color:var(--mute)}
.tk .when{font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--mute);text-align:right}
.tk .when.late{color:var(--acc-ink);font-weight:700}
.tk .when.hoje{color:var(--ink);font-weight:700}
.tk-edit{grid-column:2/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:10px;padding:12px;background:var(--sunk);border-radius:var(--r-s)}
.tk-edit .w{grid-column:1/-1}
.tk-edit label{display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--mute)}
.tk-edit .act{grid-column:1/-1;display:flex;gap:8px;align-items:center}
.tk-edit .act .sp{flex:1}
.tk-board{display:grid;grid-template-columns:repeat(3,minmax(240px,1fr));gap:12px;margin-top:12px;overflow-x:auto;align-items:start}
.tk-col{background:var(--sunk);border-radius:var(--r);padding:10px;min-height:160px}
.tk-col.drop{outline:2px dashed var(--acc)}
.tk-col h3{font-size:14px;display:flex;justify-content:space-between;padding:2px 4px 10px}
.tk-col h3 span{color:var(--mute);font-weight:500}
.tk-card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;cursor:grab}
.tk-card .t{font-weight:600;line-height:1.3;background:none;border:0;padding:0;min-height:0;text-align:left;width:100%}
.tk-card .m{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;font-size:13px;color:var(--mute);align-items:center}
.tk-card .late{color:var(--acc-ink);font-weight:700}
.tk-legacy .t{cursor:pointer}
@media(max-width:760px){
  .tk-add .l2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .tk-add .l2 label{flex-direction:column;align-items:stretch;gap:2px}.tk-add .l2 label.pj{grid-column:1/-1}
  .tk-add .l2 label.al{flex-direction:row;align-items:center}
  .tk-add .l2 input[list]{width:100%}
  .tk-add .l1 input{font-size:16px}
  .tk-edit{grid-template-columns:1fr}
  .tk{grid-template-columns:24px minmax(0,1fr)}.tk .when{grid-column:2;text-align:left}
  .tk-board{grid-template-columns:repeat(3,82vw)}
  .tk-bar select{max-width:none;flex:1 1 40%}
}
`;
document.head.appendChild(css);

// ---- ajudantes ----
const equipeIdx = id => Math.max(0, crm.equipe.findIndex(e => e.user_id === id));
const av = id => { const n = crm.nomeDe(id); return `<span class="av c${equipeIdx(id) % 5}" aria-hidden="true">${esc((n[0] || "?").toUpperCase())}</span>`; };
const statusOf = t => t.feito_em ? "feito" : t.status === "fazendo" ? "fazendo" : "a_fazer";
const mine = t => !crm.me?.id || t.responsavel === crm.me.id || (!t.responsavel && t.criado_por === crm.me.id);
const leadDe = id => id && crm.leads.find(l => l.id === id);
const ctDe = id => id && contratos.find(c => c.id === id);
function projeto(t) {
  const ct = ctDe(t.contrato_id), lid = t.lead_id || ct?.lead_id, l = leadDe(lid);
  if (l) return { key: "l:" + l.id, nome: l.name, tipo: ct || l.contratoId ? "cliente" : (l.stage || "lead").toLowerCase(), lead: l.id, ct: ct?.id || l.contratoId || null };
  if (ct) return { key: "c:" + ct.id, nome: ct.cliente, tipo: "cliente", lead: null, ct: ct.id };
  if (lid) return { key: "l:" + lid, nome: lid, tipo: "lead", lead: lid, ct: null };
  return { key: "-", nome: "Interna", tipo: "", lead: null, ct: null };
}
// Opções de projeto para os campos: leads ativos e clientes com contrato. O texto escolhido volta a ser um id.
function projOpcoes() {
  const ops = [];
  for (const c of contratos) ops.push({ label: `${c.cliente} (cliente)`, lead_id: c.lead_id || null, contrato_id: c.id });
  for (const l of crm.leads) if (l.priority !== "Descartar" && !contratos.some(c => c.lead_id === l.id)) ops.push({ label: l.name, lead_id: l.id, contrato_id: null });
  return ops;
}
const projLabel = (lead_id, contrato_id) => { const o = projOpcoes().find(o => (contrato_id && o.contrato_id === contrato_id) || (!contrato_id && lead_id && o.lead_id === lead_id)); return o ? o.label : lead_id || ""; };
const projDoTexto = txt => { const s = String(txt || "").trim(); if (!s) return { lead_id: null, contrato_id: null }; const o = projOpcoes().find(o => o.label === s) || projOpcoes().find(o => o.label.toLowerCase() === s.toLowerCase()); return o ? { lead_id: o.lead_id, contrato_id: o.contrato_id } : null; };
const datalist = () => `<datalist id="tkProjs">${projOpcoes().map(o => `<option value="${esc(o.label)}"></option>`).join("")}</datalist>`;
const equipeOpts = sel => `<option value="">Sem responsável</option>` + crm.equipe.map(e => `<option value="${esc(e.user_id)}" ${e.user_id === sel ? "selected" : ""}>${esc(e.nome)}</option>`).join("");

function prazoGrupo(d) {
  const t = today();
  if (!d) return "Sem prazo";
  if (d < t) return "Atrasadas";
  if (d === t) return "Hoje";
  if (d === addDays(t, 1)) return "Amanhã";
  if (d <= addDays(t, 7)) return "Próximos 7 dias";
  return "Mais adiante";
}
const ORDEM = ["Atrasadas", "Hoje", "Amanhã", "Próximos 7 dias", "Mais adiante", "Sem prazo"];

function filtradas(incluirFeitas) {
  const q = busca.trim().toLowerCase();
  return rows.filter(x => (incluirFeitas || !x.feito_em)
    && (quem === "todos" || (quem === "eu" ? mine(x) : quem === "-" ? !x.responsavel : x.responsavel === quem))
    && (!proj || projeto(x).key === proj)
    && (!q || [x.titulo, x.notas, projeto(x).nome].join(" ").toLowerCase().includes(q)));
}
const ordenar = a => a.sort((x, y) => String(x.vence_em || "9").localeCompare(String(y.vence_em || "9")) || (x.prioridade === "alta" ? -1 : y.prioridade === "alta" ? 1 : 0) || String(x.titulo).localeCompare(String(y.titulo)));

// ---- desenho ----
function meta(x, semProj) {
  const semResp = grupo === "pessoa";
  const p = projeto(x), st = statusOf(x);
  return `${st === "fazendo" ? `<span class="pill info">Fazendo</span>` : ""}${x.prioridade === "alta" ? `<span class="pill late">Alta</span>` : ""}`
    + (semResp ? "" : x.responsavel ? `<span class="chip">${av(x.responsavel)}${esc(crm.primeiro(crm.nomeDe(x.responsavel)) || "alguém")}</span>` : `<span class="chip none">Sem responsável</span>`)
    + (semProj ? "" : p.key === "-" ? `<span class="chip none">Interna</span>` : `<button class="chip proj" ${p.lead ? `data-lead="${esc(p.lead)}"` : `data-ct="${esc(p.ct)}"`} title="Abrir ${esc(p.nome)}">${esc(p.nome)}${p.tipo ? ` <small>${esc(p.tipo)}</small>` : ""}</button>`)
    + (x.notas ? `<span title="${esc(x.notas)}">· tem notas</span>` : "")
    + (x.feito_em ? `<span>· feita ${esc(quando(String(x.feito_em).slice(0, 10)))}${x.feito_por ? " por " + esc(crm.primeiro(crm.nomeDe(x.feito_por))) : ""}</span>` : "");
}
function linha(x, semProj) {
  const t = today(), done = !!x.feito_em, late = !done && x.vence_em && x.vence_em < t;
  return `<div class="tk ${done ? "done" : ""}" data-tk="${esc(x.id)}">
    <input type="checkbox" ${done ? "checked" : ""} aria-label="${done ? "Reabrir" : "Concluir"}: ${esc(x.titulo)}" data-done>
    <div><button class="t" data-open aria-expanded="${aberta === x.id}">${esc(x.titulo)}</button><div class="m">${meta(x, semProj)}</div></div>
    <span class="when ${late ? "late" : x.vence_em === t && !done ? "hoje" : ""}">${x.vence_em ? esc(late ? "venceu " + quando(x.vence_em) : quando(x.vence_em)) : ""}</span>
    ${aberta === x.id ? editForm(x) : ""}
  </div>`;
}
function editForm(x) {
  return `<form class="tk-edit" data-edit>
    <label class="w">Tarefa<input name="titulo" value="${esc(x.titulo)}" required></label>
    <label>Responsável<select name="responsavel">${equipeOpts(x.responsavel)}</select></label>
    <label>Prazo<input type="date" name="vence_em" value="${esc(x.vence_em || "")}"></label>
    <label>Status<select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${statusOf(x) === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <label class="w">Projeto (lead ou cliente; vazio = interna)<input name="projeto" list="tkProjs" value="${esc(projLabel(x.lead_id, x.contrato_id))}" placeholder="Digite o nome do lead ou cliente"></label>
    <label>Prioridade<select name="prioridade"><option value="normal">Normal</option><option value="alta" ${x.prioridade === "alta" ? "selected" : ""}>Alta</option></select></label>
    <label class="w">Notas<textarea name="notas" rows="3">${esc(x.notas || "")}</textarea></label>
    <div class="act"><button class="pri">Salvar</button><button type="button" data-cancel>Cancelar</button><span class="sp"></span><button type="button" class="ghost" data-del>Excluir tarefa</button></div>
  </form>`;
}
function quadro(list) {
  const t = today(), cols = { a_fazer: [], fazendo: [], feito: [] };
  for (const x of list) cols[statusOf(x)].push(x);
  cols.feito = cols.feito.sort((a, b) => String(b.feito_em).localeCompare(String(a.feito_em))).slice(0, 20);
  const lim = k => abertos["q:" + k] ? 9999 : 15;
  return `<div class="tk-board">${Object.entries(STATUS).map(([k, v]) => `<div class="tk-col" data-st="${k}"><h3>${v} <span>${cols[k].length}</span></h3>${ordenar(k === "feito" ? cols[k] : [...cols[k]]).slice(0, lim(k)).map(x => {
    const p = projeto(x), late = !x.feito_em && x.vence_em && x.vence_em < t;
    return `<div class="tk-card" draggable="true" data-tk="${esc(x.id)}"><button class="t" data-open-card>${esc(x.titulo)}</button><div class="m">${x.responsavel ? `<span class="chip">${av(x.responsavel)}${esc(crm.primeiro(crm.nomeDe(x.responsavel)))}</span>` : ""}${p.key !== "-" ? `<button class="chip proj" ${p.lead ? `data-lead="${esc(p.lead)}"` : `data-ct="${esc(p.ct)}"`}>${esc(p.nome)}</button>` : ""}${x.vence_em ? `<span class="${late ? "late" : ""}">${esc(quando(x.vence_em))}</span>` : ""}${x.prioridade === "alta" ? `<span class="pill late">Alta</span>` : ""}</div></div>`;
  }).join("") || `<p class="note" style="padding:0 4px">${k === "fazendo" ? "Arraste para cá o que está em andamento." : "Nada aqui."}</p>`}${cols[k].length > lim(k) ? `<button class="more" data-abre="q:${k}">Mostrar mais ${cols[k].length - lim(k)}</button>` : ""}</div>`).join("")}</div>`;
}
function legado() { // antes do tarefas-v2.sql: os próximos passos ainda moram só no lead
  const nome = crm.me?.nome;
  const dono = l => l.nextStepResp || l.resp || "";
  const ls = crm.leads.filter(l => l.nextStep && !CLOSED.includes(l.stage) && l.priority !== "Descartar" && (quem !== "eu" || !dono(l) || dono(l) === nome))
    .sort((a, b) => String(a.nextStepDate || "9").localeCompare(String(b.nextStepDate || "9")));
  if (!ls.length) return "";
  return `<h2 class="tk-grp">Próximos passos dos leads <span>${ls.length}</span></h2><div class="tk-list tk-legacy">${ls.slice(0, 60).map(l => `<div class="tk"><span></span><div><button class="t" data-lead="${esc(l.id)}">${esc(l.nextStep)}</button><div class="m">${dono(l) ? `<span class="chip">${esc(dono(l))}</span>` : ""}<button class="chip proj" data-lead="${esc(l.id)}">${esc(l.name)}</button></div></div><span class="when ${l.nextStepDate && l.nextStepDate < today() ? "late" : ""}">${esc(l.nextStepDate ? quando(l.nextStepDate) : "")}</span></div>`).join("")}</div>`;
}

function draw() {
  if (root.hidden) return;
  if (semTabela) { root.innerHTML = crm.pedirSql("gestao.sql"); return; }
  const keepFocus = document.activeElement?.closest?.("#tkAdd") ? document.activeElement.name : null;
  const keepVal = keepFocus === "titulo" ? document.activeElement.value : null;
  const t = today(), p = prefill || {};
  const abertasTodas = filtradas(false);
  const atrasadas = abertasTodas.filter(x => x.vence_em && x.vence_em < t).length, hoje = abertasTodas.filter(x => x.vence_em === t).length, fazendo = abertasTodas.filter(x => statusOf(x) === "fazendo").length;
  const projsComTarefa = [...new Map(rows.filter(x => !x.feito_em).map(x => { const pr = projeto(x); return [pr.key, pr.nome]; })).entries()].sort((a, b) => a[0] === "-" ? -1 : b[0] === "-" ? 1 : a[1].localeCompare(b[1]));
  let corpo = "";
  if (!loaded) corpo = `<div class="skel"></div><div class="skel" style="width:70%"></div>`;
  else if (grupo === "quadro") corpo = quadro(filtradas(true));
  else {
    const lista = ordenar(filtradas(false)), g = new Map();
    const chave = x => grupo === "pessoa" ? (x.responsavel || "-") : grupo === "projeto" ? projeto(x).key : prazoGrupo(x.vence_em);
    for (const x of lista) { const k = chave(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
    let ks = [...g.keys()];
    if (grupo === "prazo") ks = ORDEM.filter(k => g.has(k));
    else if (grupo === "pessoa") ks.sort((a, b) => a === "-" ? 1 : b === "-" ? -1 : crm.nomeDe(a).localeCompare(crm.nomeDe(b)));
    else ks.sort((a, b) => a === "-" ? -1 : b === "-" ? 1 : projeto(g.get(a)[0]).nome.localeCompare(projeto(g.get(b)[0]).nome));
    corpo = ks.map(k => {
      const its = g.get(k), muitos = its.length > 12 && !abertos[k];
      const titulo = grupo === "pessoa" ? (k === "-" ? "Sem responsável" : `${av(k)} ${esc(crm.nomeDe(k))}`) : grupo === "projeto" ? (k === "-" ? "Internas (da empresa)" : esc(projeto(its[0]).nome)) : esc(k);
      const fechado = grupo === "prazo" && k === "Sem prazo" && !abertos[k] && ks.length > 1;
      return `<h2 class="tk-grp ${grupo === "prazo" && k === "Atrasadas" ? "late" : ""}">${titulo} <span>${its.length}</span>${grupo === "projeto" && k !== "-" ? `<button class="ghost sm" ${projeto(its[0]).lead ? `data-lead="${esc(projeto(its[0]).lead)}"` : `data-ct="${esc(projeto(its[0]).ct)}"`}>Abrir projeto</button>` : ""}${fechado ? `<button class="ghost sm" data-abre="${esc(k)}">Mostrar</button>` : ""}</h2>`
        + (fechado ? "" : `<div class="tk-list">${(muitos ? its.slice(0, 12) : its).map(x => linha(x, grupo === "projeto")).join("")}</div>${muitos ? `<button class="ghost sm" data-abre="${esc(k)}" style="margin-top:6px">Mostrar as ${its.length}</button>` : ""}`);
    }).join("");
    if (verFeitas) {
      const feitas = filtradas(true).filter(x => x.feito_em).sort((a, b) => String(b.feito_em).localeCompare(String(a.feito_em))).slice(0, 40);
      if (feitas.length) corpo += `<h2 class="tk-grp">Concluídas <span>${feitas.length}</span></h2><div class="tk-list">${feitas.map(x => linha(x)).join("")}</div>`;
    }
    if (!lista.length && !(verFeitas && corpo)) corpo = `<div class="empty"><h2>${busca || proj ? "Nenhuma tarefa com esse filtro" : quem === "eu" ? "Nada pendente para você" : "Nada pendente"}</h2><p>Escreva a tarefa no campo acima, escolha quem faz, até quando e de qual projeto. Na ficha do lead, a aba <b>Resumo</b> também cria tarefas já ligadas a ele.</p></div>` + corpo;
  }
  root.innerHTML = `
  <form class="tk-add" id="tkAdd" aria-label="Nova tarefa">
    <div class="l1"><input name="titulo" placeholder="O que precisa ser feito? Ex.: ligar para a Meta Sun sobre a renovação" aria-label="Nova tarefa" value="${esc(keepVal ?? p.titulo ?? "")}" required><button class="pri" ${busy ? "disabled" : ""}>Adicionar</button></div>
    <div class="l2">
      <label>Quem faz<select name="responsavel">${equipeOpts(p.responsavel ?? crm.me?.id)}</select></label>
      <label>Prazo<input type="date" name="vence_em" value="${esc(p.vence_em ?? today())}"></label>
      <label class="pj">Projeto<input name="projeto" list="tkProjs" placeholder="Lead ou cliente (vazio = interna)" value="${esc(p.lead_id || p.contrato_id ? projLabel(p.lead_id, p.contrato_id) : "")}"></label>
      <label class="al"><input type="checkbox" name="alta"> Prioridade alta</label>
    </div>
  </form>
  ${datalist()}
  <div class="tk-bar" role="toolbar" aria-label="Filtros das tarefas">
    <select id="tkQuem" aria-label="De quem"><option value="eu" ${quem === "eu" ? "selected" : ""}>Minhas tarefas</option><option value="todos" ${quem === "todos" ? "selected" : ""}>Toda a equipe</option>${crm.equipe.filter(e => e.user_id !== crm.me?.id).map(e => `<option value="${esc(e.user_id)}" ${quem === e.user_id ? "selected" : ""}>De ${esc(e.nome)}</option>`).join("")}<option value="-" ${quem === "-" ? "selected" : ""}>Sem responsável</option></select>
    <select id="tkProj" aria-label="Projeto"><option value="">Todos os projetos</option>${projsComTarefa.map(([k, n]) => `<option value="${esc(k)}" ${proj === k ? "selected" : ""}>${esc(k === "-" ? "Internas" : n)}</option>`).join("")}</select>
    <div class="seg" role="group" aria-label="Ver por">${[["prazo", "Prazo"], ["pessoa", "Pessoa"], ["projeto", "Projeto"], ["quadro", "Quadro"]].map(([k, v]) => `<button type="button" data-g="${k}" aria-pressed="${grupo === k}">${v}</button>`).join("")}</div>
    <input type="search" id="tkBusca" placeholder="Buscar tarefa" aria-label="Buscar tarefa" value="${esc(busca)}">
    ${grupo !== "quadro" ? `<label class="chk"><input type="checkbox" id="tkFeitas" ${verFeitas ? "checked" : ""}> Concluídas</label>` : ""}
  </div>
  ${loaded ? `<div class="tk-sum" aria-live="polite"><span><b>${abertasTodas.length}</b> abertas</span><span class="${atrasadas ? "late" : ""}"><b>${atrasadas}</b> atrasadas</span><span><b>${hoje}</b> para hoje</span><span><b>${fazendo}</b> em andamento</span></div>` : ""}
  ${semV2 && loaded ? `<div class="warnbox">Para os próximos passos dos leads virarem tarefas (com status e responsável), rode <b>supabase/tarefas-v2.sql</b> no SQL Editor do Supabase do CRM. Até lá, eles aparecem no fim desta lista.</div>` : ""}
  ${err ? `<div class="warnbox">${esc(err)}</div>` : ""}
  ${corpo}
  ${semV2 && loaded && grupo !== "quadro" ? legado() : ""}`;
  if (keepFocus) { const i = root.querySelector(`#tkAdd [name=${keepFocus}]`); if (i) { i.focus(); if (keepVal != null) i.setSelectionRange(i.value.length, i.value.length); } }
  if (document.activeElement?.id === "tkBusca") { }
}

function badge() {
  const t = today();
  crm.count("cTarefas", rows.filter(x => !x.feito_em && mine(x) && x.vence_em && x.vence_em <= t).length);
}

async function load() {
  const sb = crm.sb; if (!sb) return;
  const [{ data, error }, c, v2] = await Promise.all([
    sb.from("tarefas").select("*").order("vence_em", { ascending: true, nullsFirst: false }).limit(3000),
    sb.from("contratos_resumo").select("id,cliente,lead_id,situacao,status"),
    sb.from("tarefas").select("id,status,origem").limit(1)
  ]);
  loaded = true;
  if (crm.semTabela(error)) { semTabela = true; draw(); return; }
  semV2 = !!v2.error; crm.tarefasV2 = !semV2;
  err = error ? "Erro ao carregar as tarefas (" + (error.code || error.message) + ")." : "";
  rows = data || []; contratos = c.data || [];
  badge();
  window.dispatchEvent(new CustomEvent("crm:tarefas", { detail: rows }));
  const editando = root.contains(document.activeElement) && !document.activeElement.closest("#tkAdd,.tk-bar");
  if (!editando) draw();
}

const semStatus = o => { if (!semV2) return o; const { status, ...r } = o; return r; };
async function salvar(fn, ok) {
  const { error } = await fn();
  if (error) { crm.toast("Não salvou: " + (error.message || error.code)); return false; }
  if (ok) crm.toast(ok);
  await load(); return true;
}
const mudarStatus = (id, st) => salvar(() => crm.sb.from("tarefas").update(semStatus({ status: st, feito_em: st === "feito" ? new Date().toISOString() : null, feito_por: st === "feito" ? crm.me?.id || null : null })).eq("id", id),
  st === "feito" ? "Tarefa concluída." : st === "fazendo" ? "Tarefa em andamento." : "Tarefa reaberta.");
async function criar(row, ok = "Tarefa criada.") {
  return salvar(() => crm.sb.from("tarefas").insert(semStatus({ status: "a_fazer", prioridade: "normal", ...row })), ok);
}

// ---- eventos ----
root.addEventListener("submit", async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (e.target.id === "tkAdd") {
    const titulo = String(f.get("titulo") || "").trim(); if (!titulo) return;
    const pj = projDoTexto(f.get("projeto"));
    if (!pj) { crm.toast("Projeto não encontrado. Escolha um nome da lista ou deixe vazio."); return; }
    busy = true;
    const ok = await criar({ titulo, responsavel: f.get("responsavel") || null, vence_em: f.get("vence_em") || null, prioridade: f.get("alta") ? "alta" : "normal", ...pj });
    busy = false;
    if (ok) { prefill = null; draw(); root.querySelector("#tkAdd [name=titulo]")?.focus(); }
    return;
  }
  const tk = e.target.closest("[data-tk]");
  if (tk) {
    const pj = projDoTexto(f.get("projeto"));
    if (!pj) { crm.toast("Projeto não encontrado. Escolha um nome da lista ou deixe vazio."); return; }
    const st = f.get("status"), antes = rows.find(x => x.id === tk.dataset.tk);
    const ch = { titulo: String(f.get("titulo")).trim(), responsavel: f.get("responsavel") || null, vence_em: f.get("vence_em") || null, prioridade: f.get("prioridade"), notas: String(f.get("notas") || "").trim() || null, status: st, ...pj };
    if (st === "feito" && !antes?.feito_em) Object.assign(ch, { feito_em: new Date().toISOString(), feito_por: crm.me?.id || null });
    if (st !== "feito") Object.assign(ch, { feito_em: null, feito_por: null });
    if (!ch.titulo) return;
    if (await salvar(() => crm.sb.from("tarefas").update(semStatus(ch)).eq("id", tk.dataset.tk), "Tarefa salva.")) { aberta = null; draw(); }
  }
});
root.addEventListener("input", e => { if (e.target.id === "tkBusca") { busca = e.target.value; const pos = e.target.selectionStart; draw(); const i = $("#tkBusca"); i.focus(); i.setSelectionRange(pos, pos); } });
root.addEventListener("change", async e => {
  if (e.target.id === "tkQuem") { quem = e.target.value; draw(); return; }
  if (e.target.id === "tkProj") { proj = e.target.value; draw(); return; }
  if (e.target.id === "tkFeitas") { verFeitas = e.target.checked; draw(); return; }
  if (e.target.matches("[data-done]")) await mudarStatus(e.target.closest("[data-tk]").dataset.tk, e.target.checked ? "feito" : "a_fazer");
});
root.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.g) { grupo = b.dataset.g; aberta = null; draw(); return; }
  if (b.dataset.abre) { abertos[b.dataset.abre] = true; draw(); return; }
  if (b.dataset.lead) { crm.openLead?.(b.dataset.lead); return; }
  if (b.dataset.ct) { crm.openContrato?.(b.dataset.ct); return; }
  const tk = b.closest("[data-tk]"); if (!tk) return;
  if (b.hasAttribute("data-open-card")) { grupo = "prazo"; aberta = tk.dataset.tk; quem = "todos"; draw(); root.querySelector(".tk-edit")?.scrollIntoView({ block: "center" }); return; }
  if (b.hasAttribute("data-open")) { aberta = aberta === tk.dataset.tk ? null : tk.dataset.tk; draw(); root.querySelector("[data-edit] [name=titulo]")?.focus(); return; }
  if (b.hasAttribute("data-cancel")) { aberta = null; draw(); return; }
  if (b.hasAttribute("data-del")) {
    if (b.dataset.arm) { if (await salvar(() => crm.sb.from("tarefas").delete().eq("id", tk.dataset.tk), "Tarefa excluída.")) aberta = null; draw(); }
    else { b.dataset.arm = "1"; b.textContent = "Confirmar exclusão"; }
  }
});
root.addEventListener("dragstart", e => { const c = e.target.closest(".tk-card"); if (c) e.dataTransfer.setData("text/plain", c.dataset.tk); });
root.addEventListener("dragover", e => { const c = e.target.closest(".tk-col"); if (c) { e.preventDefault(); c.classList.add("drop"); } });
root.addEventListener("dragleave", e => { const c = e.target.closest(".tk-col"); if (c && !c.contains(e.relatedTarget)) c.classList.remove("drop"); });
root.addEventListener("drop", e => { const c = e.target.closest(".tk-col"); if (!c) return; e.preventDefault(); c.classList.remove("drop"); const id = e.dataTransfer.getData("text/plain"), x = rows.find(r => r.id === id); if (x && statusOf(x) !== c.dataset.st) mudarStatus(id, c.dataset.st); });

// ---- usado por outras telas ----
crm.novaTarefa = (p = {}) => { prefill = p; if (crm.view !== "tarefas") location.hash = "tarefas"; else draw(); setTimeout(() => { const i = root.querySelector("#tkAdd [name=titulo]"); i?.focus(); i?.select(); }, 30); };
crm.tarefas = () => rows;
crm.tarefasDoLead = id => ordenar(rows.filter(x => x.lead_id === id || (x.contrato_id && contratos.find(c => c.id === x.contrato_id)?.lead_id === id)));
crm.proximaTarefa = id => crm.tarefasDoLead(id).find(x => !x.feito_em) || null;
crm.criarTarefa = row => criar(row);
crm.statusTarefa = (id, st) => mudarStatus(id, st);
crm.avatar = av;
crm.tarefaStatus = statusOf;

window.addEventListener("crm:view", e => { if (e.detail === "tarefas") draw(); });
window.addEventListener("crm:leads", () => { if (crm.view === "tarefas" && !root.contains(document.activeElement)) draw(); });
window.addEventListener("crm:equipe", () => { badge(); draw(); });

(async () => {
  try { await window.crmDbReady; } catch { }
  if (!window.crmSb) { loaded = true; err = "Sem conexão com o banco."; draw(); return; }
  crm.sb = crm.sb || window.crmSb;
  await load();
  if (semTabela) return;
  let t;
  crm.sb.channel("rt-tarefas").on("postgres_changes", { event: "*", schema: "public", table: "tarefas" }, () => { clearTimeout(t); t = setTimeout(load, 300); }).subscribe();
})();
draw();
})();
