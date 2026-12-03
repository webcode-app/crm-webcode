// Metas da equipe com progresso calculado pelos dados do CRM. Tabela "metas" (supabase/gestao.sql).
// abordados = leads com 1ª abordagem no período · reunioes = leads que entraram em "Reunião" no período
// fechados = contratos iniciados no período · receita = dinheiro recebido no período · manual = número digitado
(() => {
const { esc, today, addDays, brl, fmt, fmtCurto } = window.crm;
const $ = s => document.querySelector(s);
const root = $("#metas");
const IND = { abordados: "Leads abordados", reunioes: "Reuniões marcadas", fechados: "Contratos fechados", receita: "Receita recebida (R$)", manual: "Outro (atualizo à mão)" };
let rows = [], contratos = [], loaded = false, semTabela = false, err = "", form = null, verAntigas = false;

const css = document.createElement("style");
css.textContent = `
#metas{padding-bottom:48px}
.mt-list{display:grid;gap:10px;margin-top:8px}
.mt{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;align-items:center}
.mt h3{font-size:1rem}
.mt .m{font-size:13px;color:var(--mute)}
.mt .v{font-size:1.35rem;font-weight:700;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.mt .v small{font-size:.8rem;color:var(--mute);font-weight:500}
.mt .track{grid-column:1/-1;height:8px;border-radius:4px;background:var(--sunk);position:relative;margin-top:6px}
.mt .track i{position:absolute;inset:0 auto 0 0;border-radius:4px;background:light-dark(#0b1f4b,#5b8ef0)}
.mt.ok .track i{background:var(--ok)}
.mt .track b{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);opacity:.45;border-radius:1px}
.mt .foot{grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:4px;font-size:13px}
.mt .foot .sp{flex:1}
.mt .foot button{min-height:30px;padding:2px 10px;font-size:13px}
.mt .foot input{min-height:30px;padding:2px 8px;width:110px;font-size:14px}
.mt-form{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;margin:8px 0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 12px}
.mt-form label{display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--mute)}
.mt-form .w2{grid-column:span 2}.mt-form .w{grid-column:1/-1}
.mt-form .act{grid-column:1/-1;display:flex;gap:8px}
@media(max-width:700px){.mt-form{grid-template-columns:1fr 1fr}.mt-form .w2{grid-column:1/-1}}
`;
document.head.appendChild(css);

const dentro = (d, m) => d && String(d).slice(0, 10) >= m.inicio && String(d).slice(0, 10) <= m.fim;
function atual(m) {
  const nome = m.responsavel ? crm.nomeDe(m.responsavel) : "";
  const doResp = l => !m.responsavel || l.resp === nome;
  if (m.indicador === "abordados") return crm.leads.filter(l => doResp(l) && dentro(l.firstContactDate, m)).length;
  if (m.indicador === "reunioes") return crm.leads.filter(l => doResp(l) && dentro(l.etapas?.["Reunião"] || l.etapas?.["Reunião marcada"], m)).length;
  if (m.indicador === "fechados") return contratos.filter(c => (!m.responsavel || c.criado_por === m.responsavel) && dentro(c.inicio, m)).length;
  if (m.indicador === "receita") return (crm.financas?.movs() || []).filter(x => x.tipo === "receita" && dentro(x.pago_em, m)).reduce((s, x) => s + x.valor, 0);
  return Number(m.atual_manual || 0);
}
const dias = (a, b) => Math.round((new Date(b + "T12:00Z") - new Date(a + "T12:00Z")) / 864e5);
function situacao(m, v) {
  const t = today(), tot = dias(m.inicio, m.fim) + 1, foi = Math.min(tot, Math.max(0, dias(m.inicio, t) + 1));
  const esperado = m.alvo * foi / tot;
  if (v >= m.alvo) return ["Meta batida", "ok", foi / tot];
  if (t > m.fim) return ["Encerrada sem bater", "late", 1];
  if (t < m.inicio) return [`Começa ${fmtCurto(m.inicio)}`, "", 0];
  const falta = dias(t, m.fim);
  return [v >= esperado ? `No ritmo · ${falta} ${falta === 1 ? "dia" : "dias"} para acabar` : `Abaixo do ritmo · faltam ${fmtN(m, m.alvo - v)} em ${falta + 1} ${falta === 0 ? "dia" : "dias"}`, v >= esperado ? "ok" : "warn", foi / tot];
}
const fmtN = (m, n) => m.indicador === "receita" ? brl(n) : Math.round(n * 10) / 10;
crm.metas = () => rows.filter(m => m.fim >= today() && m.inicio <= today()).map(m => ({ ...m, valor: atual(m), sit: situacao(m, atual(m)) }));

function card(m) {
  const v = atual(m), [sit, cls, frac] = situacao(m, v), pct = Math.min(100, v / m.alvo * 100);
  return `<article class="mt ${v >= m.alvo ? "ok" : ""}" data-mt="${esc(m.id)}">
    <div><h3>${esc(m.titulo)}</h3><div class="m">${esc(IND[m.indicador])} · ${esc(fmt(m.inicio))} a ${esc(fmt(m.fim))}${m.responsavel ? " · " + esc(crm.nomeDe(m.responsavel) || "") : " · equipe toda"}</div></div>
    <div class="v">${esc(fmtN(m, v))} <small>de ${esc(fmtN(m, Number(m.alvo)))}</small></div>
    <div class="track" role="progressbar" aria-label="${esc(m.titulo)}" aria-valuemin="0" aria-valuemax="${esc(m.alvo)}" aria-valuenow="${esc(v)}"><i style="width:${pct.toFixed(1)}%"></i>${frac > 0 && frac < 1 ? `<b style="left:${(frac * 100).toFixed(1)}%" title="Onde deveria estar hoje"></b>` : ""}</div>
    <div class="foot"><span class="pill ${cls}">${esc(sit)}</span>${m.notas ? `<span class="note">${esc(m.notas)}</span>` : ""}<span class="sp"></span>
    ${m.indicador === "manual" ? `<label class="note">Atual <input type="number" step="any" value="${esc(m.atual_manual)}" data-manual aria-label="Valor atual"></label>` : ""}
    <button data-edit>Editar</button><button data-del>Excluir</button></div>
  </article>`;
}

function formHtml(f) {
  return `<form class="mt-form" id="mtForm">
    <label class="w2">Meta<input name="titulo" value="${esc(f.titulo || "")}" placeholder="ex.: Abordar 60 leads na quinzena" required></label>
    <label>O que conta<select name="indicador">${Object.entries(IND).map(([k, l]) => `<option value="${k}" ${f.indicador === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Alvo<input name="alvo" type="number" step="any" min="0.01" value="${esc(f.alvo ?? "")}" required></label>
    <label>Início<input name="inicio" type="date" value="${esc(f.inicio || today())}" required></label>
    <label>Fim<input name="fim" type="date" value="${esc(f.fim || addDays(today(), 14))}" required></label>
    <label class="w2">De quem<select name="responsavel"><option value="">Equipe toda</option>${crm.equipe.map(e => `<option value="${esc(e.user_id)}" ${e.user_id === f.responsavel ? "selected" : ""}>${esc(e.nome)}</option>`).join("")}</select></label>
    <label class="w">Observação<input name="notas" value="${esc(f.notas || "")}"></label>
    <div class="act"><button class="pri">${f.id ? "Salvar" : "Criar meta"}</button><button type="button" data-cancel>Cancelar</button></div>
  </form>`;
}

function draw() {
  if (root.hidden) return;
  if (semTabela) { root.innerHTML = crm.pedirSql("gestao.sql"); return; }
  const t = today();
  const ativas = rows.filter(m => m.fim >= t), antigas = rows.filter(m => m.fim < t);
  root.innerHTML = `<div class="bar"><button class="pri" data-novo>Nova meta</button>${antigas.length ? `<label class="note"><input type="checkbox" id="mtOld" ${verAntigas ? "checked" : ""} style="min-height:0;accent-color:var(--acc)"> Mostrar encerradas (${antigas.length})</label>` : ""}</div>
  ${err ? `<div class="warnbox">${esc(err)}</div>` : ""}
  ${form ? formHtml(form) : ""}
  ${!loaded ? `<div class="skel"></div>` : !rows.length && !form ? `<div class="empty"><h2>Nenhuma meta ainda</h2><p>Crie as metas da quinzena com o Pedro, por exemplo <b>60 leads abordados</b>, <b>8 reuniões</b> e <b>3 contratos</b>. O progresso se calcula sozinho a partir do funil, dos contratos e do financeiro, e a marca na barra mostra onde vocês deveriam estar hoje.</p></div>` : ""}
  <div class="mt-list">${ativas.map(card).join("")}${verAntigas ? antigas.map(card).join("") : ""}</div>
  <p class="note" style="margin-top:14px">Reuniões contam a partir de quando o lead passa para "Reunião" nesta versão do CRM. Metas com responsável contam só os leads e contratos daquela pessoa.</p>`;
}

async function load() {
  const sb = window.crmSb; if (!sb) return;
  const [m, c] = await Promise.all([sb.from("metas").select("*").order("fim"), sb.from("contratos").select("id,inicio,criado_por")]);
  loaded = true;
  if (crm.semTabela(m.error)) { semTabela = true; draw(); return; }
  err = m.error ? "Erro ao carregar metas (" + (m.error.code || m.error.message) + ")." : "";
  rows = m.data || []; contratos = c.data || [];
  window.dispatchEvent(new CustomEvent("crm:metas"));
  if (!root.contains(document.activeElement)) draw();
}
async function rodar(fn, ok) { const { error } = await fn(); if (error) { crm.toast("Não deu certo: " + (error.message || error.code)); return false; } crm.toast(ok); await load(); return true; }

root.addEventListener("submit", async e => {
  if (e.target.id !== "mtForm") return; e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  const row = { titulo: f.titulo.trim(), indicador: f.indicador, alvo: Number(f.alvo), inicio: f.inicio, fim: f.fim, responsavel: f.responsavel || null, notas: f.notas.trim() || null };
  if (row.fim < row.inicio) { crm.toast("O fim precisa ser depois do início."); return; }
  const ok = form.id ? await rodar(() => crm.sb.from("metas").update(row).eq("id", form.id), "Meta salva.") : await rodar(() => crm.sb.from("metas").insert(row), "Meta criada.");
  if (ok) { form = null; draw(); }
});
root.addEventListener("change", async e => {
  if (e.target.id === "mtOld") { verAntigas = e.target.checked; draw(); return; }
  if (e.target.matches("[data-manual]")) { const id = e.target.closest("[data-mt]").dataset.mt; await rodar(() => crm.sb.from("metas").update({ atual_manual: Number(e.target.value || 0) }).eq("id", id), "Progresso atualizado."); }
});
root.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.hasAttribute("data-novo")) { form = {}; draw(); root.querySelector("#mtForm [name=titulo]")?.focus(); return; }
  if (b.hasAttribute("data-cancel")) { form = null; draw(); return; }
  const card = b.closest("[data-mt]"); if (!card) return;
  if (b.hasAttribute("data-edit")) { form = { ...rows.find(m => m.id === card.dataset.mt) }; draw(); root.querySelector("#mtForm")?.scrollIntoView({ block: "nearest" }); return; }
  if (b.hasAttribute("data-del")) { if (!b.dataset.arm) { b.dataset.arm = "1"; b.textContent = "Confirmar exclusão"; return; } await rodar(() => crm.sb.from("metas").delete().eq("id", card.dataset.mt), "Meta excluída."); }
});

window.addEventListener("crm:view", e => { if (e.detail === "metas") draw(); });
for (const ev of ["crm:leads", "crm:financas", "crm:equipe"]) window.addEventListener(ev, () => { window.dispatchEvent(new CustomEvent("crm:metas")); if (crm.view === "metas" && !root.contains(document.activeElement)) draw(); });
(async () => {
  try { await window.crmDbReady; } catch { }
  if (!window.crmSb) { loaded = true; err = "Sem conexão com o banco."; draw(); return; }
  await load();
  if (semTabela) return;
  let t;
  window.crmSb.channel("rt-metas").on("postgres_changes", { event: "*", schema: "public", table: "metas" }, () => { clearTimeout(t); t = setTimeout(load, 300); }).subscribe();
})();
draw();
})();
