// Tarefas da equipe: o que fazer, de quem é e até quando. Tabela "tarefas" (supabase/gestao.sql).
// Os próximos passos marcados nos leads do funil aparecem junto, para a agenda ficar num lugar só.
(() => {
const { esc, today, addDays, fmtCurto, quando } = window.crm;
const $ = s => document.querySelector(s);
const root = $("#tarefas");
let verTodosFunil = false, rows = [], loaded = false, semTabela = false, err = "", quem = "eu", verFeitas = false, verFunil = true, aberta = null, prefill = null, busy = false;

const css = document.createElement("style");
css.textContent = `
#tarefas{padding-bottom:48px}
.tk-add{display:grid;grid-template-columns:minmax(0,1fr) 170px 160px auto auto;gap:8px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:10px;margin:8px 0 4px}
.tk-add label{display:flex;align-items:center;gap:6px;font-size:14px;color:var(--mute);white-space:nowrap}
.tk-add input[type=checkbox]{min-height:0;width:18px;height:18px;accent-color:var(--acc)}
.tk-grp{margin:18px 0 6px;font-size:14px;font-weight:600;display:flex;gap:8px;align-items:baseline}
.tk-grp span{color:var(--mute);font-weight:500;font-variant-numeric:tabular-nums}
.tk-grp.late{color:var(--acc-ink)}
.tk-list{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);overflow:hidden}
.tk{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:4px 10px;align-items:start;padding:10px 14px;border-bottom:1px solid var(--line)}
.tk:last-child{border-bottom:0}
.tk input[type=checkbox]{width:20px;height:20px;min-height:0;margin:2px 0 0;accent-color:var(--ok);cursor:pointer}
.tk .t{font-weight:500;cursor:pointer;background:none;border:0;padding:0;min-height:0;text-align:left;display:block;width:100%;font-weight:500}
.tk .t:hover{color:var(--acc-ink)}
.tk .m{display:flex;gap:6px;flex-wrap:wrap;margin-top:3px;font-size:13px;color:var(--mute);align-items:center}
.tk .m button{min-height:0;padding:0;border:0;background:none;color:var(--info);font-size:13px;text-decoration:underline;text-underline-offset:3px}
.tk.done .t{text-decoration:line-through;color:var(--mute)}
.tk .when{font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--mute)}
.tk .when.late{color:var(--acc-ink);font-weight:600}
.tk.funil .ico{width:20px;height:20px;border-radius:5px;border:1.5px dashed var(--mute);margin-top:2px}
.tk-step-owner{display:inline-flex;align-items:center;gap:4px;color:var(--mute)}
.tk-step-owner select{min-height:28px;padding:2px 24px 2px 6px;font-size:13px;border-radius:6px}
.tk-edit{grid-column:2/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:8px}
.tk-edit .w{grid-column:1/-1}
.tk-edit label{display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--mute)}
.tk-edit .act{grid-column:1/-1;display:flex;gap:8px;align-items:center}
.tk-edit .act .sp{flex:1}
@media(max-width:760px){.tk-add{grid-template-columns:1fr 1fr}.tk-add input[name=titulo]{grid-column:1/-1}.tk-edit{grid-template-columns:1fr}}
`;
document.head.appendChild(css);

const mine = t => !crm.me?.id || t.responsavel === crm.me.id || (!t.responsavel && t.criado_por === crm.me.id);
const equipeOpts = sel => `<option value="">Sem responsável</option>` + crm.equipe.map(e => `<option value="${esc(e.user_id)}" ${e.user_id === sel ? "selected" : ""}>${esc(e.nome)}</option>`).join("");

function grupo(d) {
  const t = today();
  if (!d) return "Sem data";
  if (d < t) return "Atrasadas";
  if (d === t) return "Hoje";
  if (d === addDays(t, 1)) return "Amanhã";
  if (d <= addDays(t, 7)) return "Próximos 7 dias";
  return "Mais adiante";
}
const ORDEM = ["Atrasadas", "Hoje", "Amanhã", "Próximos 7 dias", "Mais adiante", "Sem data"];

function itens() {
  const t = rows.filter(x => !x.feito_em && (quem === "todos" || mine(x))).map(x => ({ k: "t", d: x.vence_em, x }));
  return t.sort((a, b) => String(a.d || "9").localeCompare(String(b.d || "9")) || (a.x.prioridade === "alta" ? -1 : 0));
}

function passosFunil() {
  const nome = crm.me?.nome, lim = addDays(today(), 7);
  const owner = l => l.nextStepResp === undefined || l.nextStepResp === null ? l.resp : l.nextStepResp;
  return crm.leads.filter(l => l.nextStepDate && l.nextStepDate <= lim && !["Fechado", "Perdido", "Sem resposta"].includes(l.stage) && l.priority !== "Descartar" && !(quem === "eu" && owner(l) && owner(l) !== nome))
    .sort((a, b) => String(a.nextStepDate).localeCompare(String(b.nextStepDate)) || (a.priority || "Z").localeCompare(b.priority || "Z"));
}

function sugestaoPasso(titulo = "") {
  const s = titulo.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const alvo = /webcode|gerar (o )?site|revisar (foto|site|pagina)|pagina/.test(s) ? "WebCode"
    : /ligar|ligacao|telefon|cold.?call/.test(s) ? "Pedro"
    : /reuniao|venda|proposta|fechar negocio/.test(s) ? "Rafael" : "";
  return crm.equipe.find(e => e.nome?.toLocaleLowerCase("pt-BR") === alvo.toLocaleLowerCase("pt-BR"))?.nome || "";
}
crm.sugestaoProximoPasso = sugestaoPasso;

function nomeRespDoPasso(l) { return l.nextStepResp === undefined || l.nextStepResp === null ? sugestaoPasso(l.nextStep) : l.nextStepResp; }
function passoRespOpts(l) {
  const nome = nomeRespDoPasso(l), lista = [...crm.equipe];
  if (nome && !lista.some(e => e.nome === nome)) lista.push({ nome, user_id: nome });
  return `<option value="">Sem responsável</option>` + lista.map(e => `<option value="${esc(e.nome)}" ${e.nome === nome ? "selected" : ""}>${esc(e.nome)}${!l.nextStepResp && e.nome === nome ? " (sugestão)" : ""}</option>`).join("");
}

function linha(it) {
  const t = today();
  if (it.k === "l") {
    const l = it.x;
    return `<div class="tk funil"><span class="ico" aria-hidden="true"></span><div><button class="t" data-lead="${esc(l.id)}">${esc(l.nextStep || "Próximo passo")} · ${esc(l.name)}</button><div class="m"><span>Próximo passo do funil</span><span>${esc(l.stage || "")}</span>${l.resp ? `<span>Lead: ${esc(crm.primeiro(l.resp))}</span>` : ""}<label class="tk-step-owner">Tarefa: <select data-step-owner="${esc(l.id)}" aria-label="Responsável pelo próximo passo de ${esc(l.name)}">${passoRespOpts(l)}</select></label></div></div><span class="when ${l.nextStepDate < t ? "late" : ""}">${esc(quando(l.nextStepDate))}</span></div>`;
  }
  const x = it.x, done = !!x.feito_em, lead = x.lead_id && crm.leads.find(l => l.id === x.lead_id);
  return `<div class="tk ${done ? "done" : ""}" data-tk="${esc(x.id)}">
    <input type="checkbox" ${done ? "checked" : ""} aria-label="${done ? "Reabrir" : "Concluir"}: ${esc(x.titulo)}" data-done>
    <div><button class="t" data-open aria-expanded="${aberta === x.id}">${esc(x.titulo)}</button>
    <div class="m">${x.prioridade === "alta" ? `<span class="pill late">Alta</span>` : ""}${x.responsavel ? `<span>${esc(crm.primeiro(crm.nomeDe(x.responsavel)) || "alguém")}</span>` : `<span>sem responsável</span>`}${lead ? `<button data-lead="${esc(lead.id)}">${esc(lead.name)}</button>` : ""}${x.contrato_id ? `<button data-ct="${esc(x.contrato_id)}">contrato</button>` : ""}${x.notas ? `<span title="${esc(x.notas)}">com notas</span>` : ""}${done ? `<span>feita ${esc(quando(String(x.feito_em).slice(0, 10)))}</span>` : ""}</div></div>
    <span class="when ${!done && x.vence_em && x.vence_em < t ? "late" : ""}">${esc(x.vence_em ? quando(x.vence_em) : "")}</span>
    ${aberta === x.id ? `<form class="tk-edit" data-edit>
      <label class="w">Tarefa<input name="titulo" value="${esc(x.titulo)}" required></label>
      <label>Responsável<select name="responsavel">${equipeOpts(x.responsavel)}</select></label>
      <label>Prazo<input type="date" name="vence_em" value="${esc(x.vence_em || "")}"></label>
      <label>Prioridade<select name="prioridade"><option value="normal">Normal</option><option value="alta" ${x.prioridade === "alta" ? "selected" : ""}>Alta</option></select></label>
      <label class="w">Notas<textarea name="notas" rows="3">${esc(x.notas || "")}</textarea></label>
      <div class="act"><button class="pri">Salvar</button><button type="button" data-cancel>Cancelar</button><span class="sp"></span><button type="button" data-del>Excluir tarefa</button></div>
    </form>` : ""}
  </div>`;
}

function draw() {
  if (root.hidden) return;
  if (semTabela) { root.innerHTML = crm.pedirSql("gestao.sql"); return; }
  const its = itens(), fun = passosFunil();
  const p = prefill || {};
  const g = {};
  for (const it of its) (g[grupo(it.d)] ||= []).push(it);
  const feitas = verFeitas ? rows.filter(x => x.feito_em && (quem === "todos" || mine(x))).sort((a, b) => String(b.feito_em).localeCompare(String(a.feito_em))).slice(0, 40) : [];
  const keep = document.activeElement?.name === "titulo" && document.activeElement.closest(".tk-add") ? document.activeElement.value : null;
  root.innerHTML = `
  <form class="tk-add" id="tkAdd" aria-label="Nova tarefa">
    <input name="titulo" placeholder="Nova tarefa (ex.: ligar para a Meta Sun sobre a renovação)" aria-label="Nova tarefa" value="${esc(keep ?? p.titulo ?? "")}" required>
    <select name="responsavel" aria-label="Responsável">${equipeOpts(p.responsavel ?? crm.me?.id)}</select>
    <input type="date" name="vence_em" aria-label="Prazo" value="${esc(p.vence_em ?? today())}">
    <label><input type="checkbox" name="alta"> Alta</label>
    <button class="pri" ${busy ? "disabled" : ""}>Adicionar</button>
  </form>
  ${p.lead_id ? `<p class="note">Ligada ao lead <b>${esc(crm.leads.find(l => l.id === p.lead_id)?.name || p.lead_id)}</b>. <button class="ghost sm" id="tkNoLead">Desligar</button></p>` : ""}
  <div class="bar">
    <div class="seg" role="group" aria-label="De quem"><button data-q="eu" aria-pressed="${quem === "eu"}">Minhas</button><button data-q="todos" aria-pressed="${quem === "todos"}">Toda a equipe</button></div>
    <button class="ghost sm" id="tkSugerirResp" title="Criação/revisão: WebCode; ligações: Pedro; reunião/venda: Rafael">Atribuir sugestões</button>
    <label class="note"><input type="checkbox" id="tkFunil" ${verFunil ? "checked" : ""} style="min-height:0;accent-color:var(--acc)"> Próximos passos do funil</label>
    <label class="note"><input type="checkbox" id="tkFeitas" ${verFeitas ? "checked" : ""} style="min-height:0;accent-color:var(--acc)"> Mostrar concluídas</label>
  </div>
  ${err ? `<div class="warnbox">${esc(err)}</div>` : ""}
  ${!loaded ? `<div class="skel"></div><div class="skel" style="width:70%"></div>` : !its.length && !feitas.length && !(verFunil && fun.length) ? `<div class="empty"><h2>Nada pendente ${quem === "eu" ? "para você" : "na equipe"}</h2><p>Escreva a tarefa no campo acima e escolha quem faz e até quando. No funil, o botão <b>Criar tarefa</b> do lead já preenche tudo.</p></div>` : ""}
  ${ORDEM.filter(k => g[k]).map(k => `<h2 class="tk-grp ${k === "Atrasadas" ? "late" : ""}">${k} <span>${g[k].length}</span></h2><div class="tk-list">${g[k].map(linha).join("")}</div>`).join("")}
  ${verFunil && fun.length ? `<h2 class="tk-grp">Próximos passos do funil <span>${fun.length} até a próxima semana</span></h2><div class="tk-list">${fun.slice(0, verTodosFunil ? 500 : 8).map(l => linha({ k: "l", x: l })).join("")}</div>${fun.length > 8 ? `<button class="ghost sm" id="tkMaisFunil" style="margin-top:6px">${verTodosFunil ? "Mostrar menos" : `Mostrar os ${fun.length}`}</button>` : ""}` : ""}
  ${feitas.length ? `<h2 class="tk-grp">Concluídas <span>${feitas.length}</span></h2><div class="tk-list">${feitas.map(x => linha({ k: "t", x })).join("")}</div>` : ""}`;
  if (keep != null) { const i = root.querySelector("#tkAdd [name=titulo]"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}

function badge() {
  const t = today();
  const n = rows.filter(x => !x.feito_em && mine(x) && x.vence_em && x.vence_em <= t).length;
  crm.count("cTarefas", n);
}

async function load() {
  const sb = crm.sb; if (!sb) return;
  const { data, error } = await sb.from("tarefas").select("*").order("vence_em", { ascending: true, nullsFirst: false }).limit(1000);
  loaded = true;
  if (crm.semTabela(error)) { semTabela = true; draw(); return; }
  err = error ? "Erro ao carregar as tarefas (" + (error.code || error.message) + ")." : "";
  rows = data || [];
  badge();
  window.dispatchEvent(new CustomEvent("crm:tarefas", { detail: rows }));
  if (!root.contains(document.activeElement) || document.activeElement.closest(".tk-add")) draw();
}

async function salvar(fn, ok) {
  const { error } = await fn();
  if (error) { crm.toast("Não salvou: " + (error.message || error.code)); return false; }
  if (ok) crm.toast(ok);
  await load(); return true;
}

root.addEventListener("submit", async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (e.target.id === "tkAdd") {
    const titulo = String(f.get("titulo") || "").trim(); if (!titulo) return;
    busy = true;
    const row = { titulo, responsavel: f.get("responsavel") || null, vence_em: f.get("vence_em") || null, prioridade: f.get("alta") ? "alta" : "normal", lead_id: prefill?.lead_id || null, contrato_id: prefill?.contrato_id || null };
    const ok = await salvar(() => crm.sb.from("tarefas").insert(row), "Tarefa criada.");
    busy = false;
    if (ok) { prefill = null; draw(); root.querySelector("#tkAdd [name=titulo]")?.focus(); }
    return;
  }
  const tk = e.target.closest("[data-tk]");
  if (tk) {
    const ch = { titulo: String(f.get("titulo")).trim(), responsavel: f.get("responsavel") || null, vence_em: f.get("vence_em") || null, prioridade: f.get("prioridade"), notas: String(f.get("notas") || "").trim() || null };
    if (!ch.titulo) return;
    if (await salvar(() => crm.sb.from("tarefas").update(ch).eq("id", tk.dataset.tk), "Tarefa salva.")) { aberta = null; draw(); }
  }
});
root.addEventListener("change", async e => {
  const leadOwner = e.target.closest("[data-step-owner]");
  if (leadOwner) {
    const lead = crm.leads.find(l => l.id === leadOwner.dataset.stepOwner);
    if (!lead || !crm.atualizarLead) return;
    const anterior = lead.nextStepResp === undefined || lead.nextStepResp === null ? nomeRespDoPasso(lead) : lead.nextStepResp;
    leadOwner.disabled = true;
    try { await crm.atualizarLead(lead.id, { nextStepResp: leadOwner.value }); crm.toast("Responsável do próximo passo salvo."); }
    catch (error) { leadOwner.value = anterior; crm.toast("Não salvou o responsável (" + (error?.code || "erro") + ")."); }
    finally { leadOwner.disabled = false; }
    return;
  }
  if (e.target.id === "tkFunil") { verFunil = e.target.checked; draw(); return; }
  if (e.target.id === "tkFeitas") { verFeitas = e.target.checked; draw(); return; }
  if (e.target.matches("[data-done]")) {
    const id = e.target.closest("[data-tk]").dataset.tk;
    const ch = e.target.checked ? { feito_em: new Date().toISOString(), feito_por: crm.me?.id || null } : { feito_em: null, feito_por: null };
    await salvar(() => crm.sb.from("tarefas").update(ch).eq("id", id), e.target.checked ? "Tarefa concluída." : "Tarefa reaberta.");
  }
});
root.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "tkSugerirResp") {
    const candidatos = crm.leads.filter(l => (l.nextStepResp === undefined || l.nextStepResp === null) && l.nextStep && !["Fechado", "Perdido", "Sem resposta"].includes(l.stage) && l.priority !== "Descartar")
      .map(l => ({ l, nome: sugestaoPasso(l.nextStep) })).filter(x => x.nome && crm.equipe.some(m => m.nome === x.nome));
    if (!candidatos.length) { crm.toast("Não há sugestões pendentes com responsável cadastrado."); return; }
    if (!window.confirm("Atribuir " + candidatos.length + " próximos passos? Criação/revisão vai para WebCode, ligações para Pedro e reunião/venda para Rafael. Cada atribuição continuará editável.")) return;
    b.disabled = true;
    const results = await Promise.allSettled(candidatos.map(x => crm.atualizarLead(x.l.id, { nextStepResp: x.nome })));
    const failed = results.filter(x => x.status === "rejected").length;
    crm.toast(failed ? (candidatos.length - failed) + " atribuídos; " + failed + " falharam." : candidatos.length + " responsáveis atribuídos.");
    b.disabled = false;
    return;
  }
  if (b.dataset.q) { quem = b.dataset.q; draw(); return; }
  if (b.id === "tkMaisFunil") { verTodosFunil = !verTodosFunil; draw(); return; }
  if (b.id === "tkNoLead") { prefill = { ...prefill, lead_id: null }; draw(); return; }
  if (b.dataset.lead) { crm.openLead?.(b.dataset.lead); return; }
  if (b.dataset.ct) { crm.openContrato?.(b.dataset.ct); return; }
  const tk = b.closest("[data-tk]"); if (!tk) return;
  if (b.hasAttribute("data-open")) { aberta = aberta === tk.dataset.tk ? null : tk.dataset.tk; draw(); root.querySelector("[data-edit] [name=titulo]")?.focus(); return; }
  if (b.hasAttribute("data-cancel")) { aberta = null; draw(); return; }
  if (b.hasAttribute("data-del")) {
    if (b.dataset.arm) { if (await salvar(() => crm.sb.from("tarefas").delete().eq("id", tk.dataset.tk), "Tarefa excluída.")) aberta = null; draw(); }
    else { b.dataset.arm = "1"; b.textContent = "Confirmar exclusão"; }
  }
});

// Usado pelo funil ("Criar tarefa" no lead) e pelo Início.
crm.novaTarefa = (p = {}) => { prefill = p; if (crm.view !== "tarefas") location.hash = "tarefas"; else draw(); setTimeout(() => { const i = root.querySelector("#tkAdd [name=titulo]"); i?.focus(); i?.select(); }, 30); };
crm.tarefas = () => rows;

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
