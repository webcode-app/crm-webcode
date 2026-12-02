// Financeiro: caixa do mês (entradas, saídas e resultado), contas a receber e a pagar.
// Entradas = parcelas dos contratos (tabela pagamentos, confirmadas pelas funções de contratos.sql)
//          + receitas avulsas (tabela lancamentos). Saídas = despesas (lancamentos). Ver supabase/gestao.sql.
(() => {
const { esc, today, addMonths, brl, brl0, fmt, fmtCurto, mesNome } = window.crm;
const $ = s => document.querySelector(s);
const root = $("#financeiro");
const CAT = {
  despesa: ["Ferramentas e software", "Hospedagem e domínios", "Anúncios", "Impostos", "Pró-labore", "Comissões", "Freelancers", "Equipamentos", "Taxas do banco e do Asaas", "Outros"],
  receita: ["Projeto avulso", "Créditos de revisão", "Setup avulso", "Outros"]
};
let pays = [], lans = [], contratos = {}, loaded = false, semTabela = false, err = "", mes = today().slice(0, 7), filtro = "todos", novo = null, editando = null, busy = false;

const css = document.createElement("style");
css.textContent = `
#financeiro{padding-bottom:48px}
.fi-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 4px}
.fi-mes{display:flex;align-items:center;gap:4px}
.fi-mes b{min-width:170px;text-align:center;font-size:1.05rem}
.fi-head .sp{flex:1}
.fi-cols{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:14px;margin-bottom:14px}
@media(max-width:980px){.fi-cols{grid-template-columns:1fr}}
.chart{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;align-items:end;height:190px;padding:8px 4px 0;border-bottom:1px solid var(--line);position:relative}
.chart .m{border:0;background:transparent;min-height:0;font-weight:400;display:flex;gap:2px;align-items:flex-end;justify-content:center;height:100%;cursor:pointer;border-radius:8px 8px 0 0;padding:0 6px}
.chart .m:hover,.chart .m.sel{background:var(--sunk)}
.chart i{display:block;width:min(22px,40%);border-radius:4px 4px 0 0;min-height:2px}
.chart .in{background:light-dark(#1d5fd6,#5b8ef0)}.chart .out{background:light-dark(#e0115f,#f0457f)}
.chart-x{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;font-size:12px;color:var(--mute);text-align:center;padding:6px 4px 0;}
.chart-x .sel{color:var(--ink);font-weight:600}
.legend{display:flex;gap:14px;font-size:13px;color:var(--mute);margin-bottom:6px}
.legend span::before{content:"";display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px;background:var(--c)}
.cats{list-style:none;margin:0;padding:0}
.cats li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;padding:6px 0;font-size:14px}
.cats li em{grid-column:1/-1;height:6px;border-radius:3px;background:var(--sunk);overflow:hidden;display:block}
.cats li em i{display:block;height:100%;border-radius:3px;background:light-dark(#e0115f,#f0457f)}
.cats b{font-weight:600;font-variant-numeric:tabular-nums}
.fi-form{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;margin:8px 0 14px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 12px}
.fi-form label{display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--mute)}
.fi-form .w2{grid-column:span 2}.fi-form .w{grid-column:1/-1}
.fi-form .act{grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.fi-form input[type=checkbox]{min-height:0;width:18px;height:18px;accent-color:var(--acc)}
.fi-form .chk{flex-direction:row;align-items:center;gap:8px;align-self:end;min-height:40px;color:var(--ink);font-size:14px}
@media(max-width:700px){.fi-form{grid-template-columns:1fr 1fr}.fi-form .w2{grid-column:1/-1}}
.fi-t td.v{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-weight:600}
.fi-t td.v.out{color:var(--acc-ink)}
.fi-t td.v.in{color:var(--ok)}
.fi-t .acts{white-space:nowrap;text-align:right}
.fi-t .acts button{min-height:32px;padding:3px 10px;font-size:13px}
`;
document.head.appendChild(css);

const ym = d => String(d || "").slice(0, 7);
// Todas as movimentações num formato só.
function movs() {
  const a = pays.map(p => ({ src: "pag", id: p.id, tipo: "receita", descricao: (p.tipo === "setup" ? "Setup" : p.tipo === "mensalidade" ? "Mensalidade " + (p.parcela ?? "") : "Avulso") + " · " + (contratos[p.contrato_id] || "contrato"), categoria: "Contratos", valor: Number(p.valor || 0), vencimento: p.vencimento, pago_em: p.pago_em, contrato_id: p.contrato_id }));
  const b = lans.map(l => ({ src: "lan", ...l, valor: Number(l.valor || 0) }));
  return [...a, ...b];
}
const noMes = (m, M) => m.pago_em ? ym(m.pago_em) === M : ym(m.vencimento) === M;
function resumo(M) {
  const ms = movs();
  const pagoIn = ms.filter(m => m.tipo === "receita" && m.pago_em && ym(m.pago_em) === M).reduce((s, m) => s + m.valor, 0);
  const pagoOut = ms.filter(m => m.tipo === "despesa" && m.pago_em && ym(m.pago_em) === M).reduce((s, m) => s + m.valor, 0);
  const abIn = ms.filter(m => m.tipo === "receita" && !m.pago_em && ym(m.vencimento) === M).reduce((s, m) => s + m.valor, 0);
  const abOut = ms.filter(m => m.tipo === "despesa" && !m.pago_em && ym(m.vencimento) === M).reduce((s, m) => s + m.valor, 0);
  return { pagoIn, pagoOut, abIn, abOut, res: pagoIn - pagoOut };
}
crm.financas = { resumo, movs, pronto: () => loaded && !semTabela };

function formHtml(v) {
  const t = v.tipo || "despesa";
  return `<form class="fi-form" id="fiForm" aria-label="${v.id ? "Editar lançamento" : "Novo lançamento"}">
    <label>Tipo<select name="tipo"><option value="despesa" ${t === "despesa" ? "selected" : ""}>Saída (despesa)</option><option value="receita" ${t === "receita" ? "selected" : ""}>Entrada (receita avulsa)</option></select></label>
    <label class="w2">Descrição<input name="descricao" value="${esc(v.descricao || "")}" placeholder="${t === "despesa" ? "ex.: Vercel Pro, anúncio no Instagram" : "ex.: landing page avulsa"}" required></label>
    <label>Categoria<input name="categoria" list="fiCats" value="${esc(v.categoria || "")}" placeholder="Escolha ou escreva"><datalist id="fiCats">${CAT[t].map(c => `<option value="${esc(c)}">`).join("")}</datalist></label>
    <label>Valor (R$)<input name="valor" type="number" step="0.01" min="0.01" inputmode="decimal" value="${esc(v.valor ?? "")}" required></label>
    <label>${t === "despesa" ? "Vencimento" : "Data prevista"}<input name="vencimento" type="date" value="${esc(v.vencimento || today())}" required></label>
    <label class="chk"><input type="checkbox" name="pago" ${v.pago_em ? "checked" : ""}> Já ${t === "despesa" ? "pago" : "recebido"}</label>
    ${v.id ? "" : `<label>Repetir todo mês<select name="repetir">${[1, 3, 6, 12, 24].map(n => `<option value="${n}">${n === 1 ? "Não repetir" : `Por ${n} meses`}</option>`).join("")}</select></label>`}
    <label class="w">Observações<input name="notas" value="${esc(v.notas || "")}"></label>
    <div class="act"><button class="pri" ${busy ? "disabled" : ""}>${v.id ? "Salvar" : "Lançar"}</button><button type="button" data-cancel>Cancelar</button>${v.id ? `<span style="flex:1"></span><button type="button" data-del="${esc(v.id)}">Excluir</button>` : ""}</div>
  </form>`;
}

function draw() {
  if (root.hidden) return;
  if (semTabela && !pays.length) { root.innerHTML = crm.pedirSql("gestao.sql"); return; }
  const r = resumo(mes);
  const ms = movs();
  const atrasIn = ms.filter(m => m.tipo === "receita" && !m.pago_em && m.vencimento < today());
  const atrasOut = ms.filter(m => m.tipo === "despesa" && !m.pago_em && m.vencimento < today());
  // gráfico: 6 meses terminando no mês escolhido
  const meses = [5, 4, 3, 2, 1, 0].map(n => addMonths(mes + "-01", -n).slice(0, 7));
  const serie = meses.map(M => ({ M, ...resumo(M) }));
  const max = Math.max(1, ...serie.map(s => Math.max(s.pagoIn, s.pagoOut)));
  // categorias de saída do mês
  const cats = {};
  for (const m of ms) if (m.tipo === "despesa" && noMes(m, mes)) cats[m.categoria || "Sem categoria"] = (cats[m.categoria || "Sem categoria"] || 0) + m.valor;
  const catL = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  const catMax = catL[0]?.[1] || 1;
  const list = ms.filter(m => noMes(m, mes) && (filtro === "todos" || (filtro === "aberto" ? !m.pago_em : m.tipo === filtro)))
    .sort((a, b) => String(a.pago_em || a.vencimento).localeCompare(String(b.pago_em || b.vencimento)));
  const t = today();
  root.innerHTML = `
  <div class="fi-head">
    <div class="fi-mes"><button class="sm" data-mes="-1" aria-label="Mês anterior"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button><b aria-live="polite">${esc(crm.Mes(mes))}</b><button class="sm" data-mes="1" aria-label="Próximo mês"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>${mes !== t.slice(0, 7) ? `<button class="ghost sm" data-mes="0">Mês atual</button>` : ""}</div>
    <span class="sp"></span>
    <button data-csv>Exportar planilha do mês</button>
    <button class="pri" data-novo>Novo lançamento</button>
  </div>
  ${semTabela ? crm.pedirSql("gestao.sql").replace("Esta parte ainda não foi ligada", "Despesas e receitas avulsas ainda não foram ligadas") : ""}
  ${err ? `<div class="warnbox">${esc(err)}</div>` : ""}
  ${novo ? formHtml(novo) : ""}
  <div class="stats">
    <div class="stat good"><b>${brl(r.pagoIn)}</b><span>Entrou no mês</span></div>
    <div class="stat"><b>${brl(r.pagoOut)}</b><span>Saiu no mês</span></div>
    <div class="stat ${r.res < 0 ? "hot" : ""}"><b>${brl(r.res)}</b><span>Resultado do mês</span></div>
    <div class="stat"><b>${brl(r.abIn)}</b><span>Ainda a receber no mês</span></div>
    <div class="stat"><b>${brl(r.abOut)}</b><span>Ainda a pagar no mês</span></div>
  </div>
  ${atrasIn.length || atrasOut.length ? `<div class="warnbox">${atrasIn.length ? `<b>${brl(atrasIn.reduce((s, m) => s + m.valor, 0))}</b> a receber em atraso (${atrasIn.length} ${atrasIn.length === 1 ? "cobrança" : "cobranças"}). ` : ""}${atrasOut.length ? `<b>${brl(atrasOut.reduce((s, m) => s + m.valor, 0))}</b> a pagar vencido (${atrasOut.length}).` : ""} <button class="ghost sm" data-filtro="aberto">Ver em aberto</button></div>` : ""}
  <div class="fi-cols">
    <section class="panel" aria-label="Entradas e saídas nos últimos 6 meses">
      <h2>Entradas e saídas, 6 meses</h2>
      <div class="legend"><span style="--c:light-dark(#1d5fd6,#5b8ef0)">Entradas</span><span style="--c:light-dark(#e0115f,#f0457f)">Saídas</span></div>
      <div class="chart" role="list">${serie.map(s => `<button class="m ${s.M === mes ? "sel" : ""}" data-ir="${s.M}" role="listitem" title="${esc(mesNome(s.M))}: entradas ${brl(s.pagoIn)}, saídas ${brl(s.pagoOut)}, resultado ${brl(s.res)}" aria-label="${esc(mesNome(s.M))}: entradas ${brl(s.pagoIn)}, saídas ${brl(s.pagoOut)}"><i class="in" style="height:${(s.pagoIn / max * 100).toFixed(1)}%"></i><i class="out" style="height:${(s.pagoOut / max * 100).toFixed(1)}%"></i></button>`).join("")}</div>
      <div class="chart-x">${serie.map(s => `<span class="${s.M === mes ? "sel" : ""}">${esc(mesNome(s.M).slice(0, 3))}<br>${esc(brl0(s.res))}</span>`).join("")}</div>
      <p class="note" style="margin:8px 0 0">Valores pagos e recebidos de fato. A linha de baixo é o resultado de cada mês. Clique num mês para abrir.</p>
    </section>
    <section class="panel" aria-label="Saídas por categoria">
      <h2>Para onde foi o dinheiro</h2>
      ${catL.length ? `<ul class="cats">${catL.map(([c, v]) => `<li><span>${esc(c)}</span><b>${brl(v)}</b><em><i style="width:${(v / catMax * 100).toFixed(1)}%"></i></em></li>`).join("")}</ul>` : `<p class="note">Nenhuma saída lançada em ${esc(mesNome(mes))}. Lance as despesas fixas (ferramentas, hospedagem, anúncios) com "Repetir todo mês" e elas aparecem sozinhas nos próximos meses.</p>`}
    </section>
  </div>
  <div class="bar">
    <div class="seg" role="group" aria-label="Mostrar">${[["todos", "Tudo"], ["receita", "Entradas"], ["despesa", "Saídas"], ["aberto", "Em aberto"]].map(([k, l]) => `<button data-filtro="${k}" aria-pressed="${filtro === k}">${l}</button>`).join("")}</div>
    <span class="note">${list.length} ${list.length === 1 ? "lançamento" : "lançamentos"}</span>
  </div>
  ${!loaded ? `<div class="skel"></div><div class="skel" style="width:60%"></div>` : list.length ? `<div class="tbl"><table class="stack fi-t"><thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead><tbody>${list.map(m => {
    const late = !m.pago_em && m.vencimento < t;
    const sit = m.pago_em ? `<span class="pill ok">${m.tipo === "despesa" ? "Pago" : "Recebido"} ${esc(fmtCurto(m.pago_em))}</span>` : late ? `<span class="pill late">Atrasado</span>` : `<span class="pill">Em aberto</span>`;
    const acts = m.src === "pag"
      ? (m.pago_em ? `<button data-pag-undo="${esc(m.id)}">Desfazer</button>` : `<button class="pri" data-pag-ok="${esc(m.id)}">Confirmar recebimento</button>`) + ` <button data-ct="${esc(m.contrato_id)}">Contrato</button>`
      : (m.pago_em ? `<button data-lan-undo="${esc(m.id)}">Desfazer</button>` : `<button class="pri" data-lan-ok="${esc(m.id)}">${m.tipo === "despesa" ? "Marcar pago" : "Marcar recebido"}</button>`) + ` <button data-edit="${esc(m.id)}">Editar</button>`;
    return `<tr><td>${esc(fmt(m.pago_em || m.vencimento))}</td><td><b>${esc(m.descricao)}</b>${m.notas ? `<br><span class="note">${esc(m.notas)}</span>` : ""}</td><td>${esc(m.categoria || "")}</td><td class="v ${m.tipo === "despesa" ? "out" : "in"}">${m.tipo === "despesa" ? "−" : "+"} ${brl(m.valor)}</td><td>${sit}</td><td class="acts">${acts}</td></tr>`;
  }).join("")}</tbody></table></div>` : `<div class="empty"><h2>Nada em ${esc(mesNome(mes))}</h2><p>As mensalidades dos contratos entram aqui sozinhas. Use <b>Novo lançamento</b> para despesas e receitas que não são de contrato.</p></div>`}`;
}

async function load() {
  const sb = crm.sb || window.crmSb; if (!sb) return;
  const [p, l, c] = await Promise.all([
    sb.from("pagamentos").select("id,contrato_id,tipo,parcela,vencimento,valor,pago_em,forma"),
    sb.from("lancamentos").select("*").order("vencimento").limit(5000),
    sb.from("contratos").select("id,cliente")
  ]);
  loaded = true;
  semTabela = crm.semTabela(l.error);
  err = p.error && !crm.semTabela(p.error) ? "Erro ao carregar pagamentos (" + (p.error.code || p.error.message) + ")." : l.error && !semTabela ? "Erro ao carregar lançamentos (" + (l.error.code || l.error.message) + ")." : "";
  pays = p.data || []; lans = l.data || []; contratos = Object.fromEntries((c.data || []).map(x => [x.id, x.cliente]));
  window.dispatchEvent(new CustomEvent("crm:financas"));
  if (!root.contains(document.activeElement) || !document.activeElement.closest("#fiForm")) draw();
}

async function rodar(fn, ok) {
  const { error } = await fn();
  if (error) { crm.toast("Não deu certo: " + (error.message || error.code)); return false; }
  crm.toast(ok); await load(); return true;
}

function csv() {
  const rows = [["Data", "Tipo", "Descrição", "Categoria", "Valor", "Situação"]];
  for (const m of movs().filter(m => noMes(m, mes))) rows.push([fmt(m.pago_em || m.vencimento), m.tipo === "despesa" ? "Saída" : "Entrada", m.descricao, m.categoria || "", (m.tipo === "despesa" ? -m.valor : m.valor).toFixed(2).replace(".", ","), m.pago_em ? "Pago" : "Em aberto"]);
  const txt = "﻿" + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" }));
  a.download = `webcode-financeiro-${mes}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

root.addEventListener("change", e => {
  if (e.target.name === "tipo" && e.target.closest("#fiForm")) { const f = new FormData(e.target.form); novo = { ...novo, ...Object.fromEntries(f), tipo: e.target.value, pago_em: f.get("pago") ? "x" : null }; draw(); }
});
root.addEventListener("submit", async e => {
  if (e.target.id !== "fiForm") return;
  e.preventDefault();
  if (semTabela) { crm.toast("Rode supabase/gestao.sql primeiro."); return; }
  const f = new FormData(e.target);
  const base = { tipo: f.get("tipo"), descricao: String(f.get("descricao")).trim(), categoria: String(f.get("categoria") || "").trim() || null, valor: Number(f.get("valor")), notas: String(f.get("notas") || "").trim() || null };
  const venc = f.get("vencimento"), pago = !!f.get("pago");
  if (!base.descricao || !(base.valor > 0)) { crm.toast("Preencha descrição e valor."); return; }
  busy = true;
  let ok;
  if (novo?.id) ok = await rodar(() => crm.sb.from("lancamentos").update({ ...base, vencimento: venc, pago_em: pago ? (novo.pago_em && novo.pago_em !== "x" ? novo.pago_em : venc <= today() ? venc : today()) : null }).eq("id", novo.id), "Lançamento salvo.");
  else {
    const n = Number(f.get("repetir") || 1), serie = n > 1 ? (crypto.randomUUID?.() || "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16))) : null;
    const rows = Array.from({ length: n }, (_, i) => ({ ...base, vencimento: addMonths(venc, i), pago_em: pago && i === 0 ? (venc <= today() ? venc : today()) : null, serie }));
    ok = await rodar(() => crm.sb.from("lancamentos").insert(rows), n > 1 ? `${n} lançamentos criados, um por mês.` : "Lançamento criado.");
  }
  busy = false;
  if (ok) { novo = null; mes = ym(venc); draw(); }
});
root.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.mes != null) { mes = b.dataset.mes === "0" ? today().slice(0, 7) : addMonths(mes + "-01", Number(b.dataset.mes)).slice(0, 7); draw(); return; }
  if (b.dataset.ir) { mes = b.dataset.ir; draw(); return; }
  if (b.dataset.filtro) { filtro = b.dataset.filtro; draw(); return; }
  if (b.hasAttribute("data-novo")) { novo = { tipo: "despesa" }; draw(); root.querySelector("#fiForm [name=descricao]")?.focus(); return; }
  if (b.hasAttribute("data-cancel")) { novo = null; draw(); return; }
  if (b.hasAttribute("data-csv")) { csv(); return; }
  if (b.dataset.edit) { novo = { ...lans.find(l => l.id === b.dataset.edit) }; draw(); root.querySelector("#fiForm")?.scrollIntoView({ block: "nearest" }); return; }
  if (b.dataset.del) {
    const l = lans.find(x => x.id === b.dataset.del);
    if (!b.dataset.arm) { b.dataset.arm = "1"; b.textContent = l?.serie ? "Excluir este (os outros meses ficam)" : "Confirmar exclusão"; return; }
    if (await rodar(() => crm.sb.from("lancamentos").delete().eq("id", b.dataset.del), "Lançamento excluído.")) { novo = null; draw(); }
    return;
  }
  if (b.dataset.ct) { crm.openContrato?.(b.dataset.ct); return; }
  b.disabled = true;
  if (b.dataset.lanOk) { const l = lans.find(x => x.id === b.dataset.lanOk); await rodar(() => crm.sb.from("lancamentos").update({ pago_em: l && l.vencimento < today() ? l.vencimento : today() }).eq("id", b.dataset.lanOk), "Marcado como pago."); }
  else if (b.dataset.lanUndo) await rodar(() => crm.sb.from("lancamentos").update({ pago_em: null }).eq("id", b.dataset.lanUndo), "Voltou para em aberto.");
  else if (b.dataset.pagOk) await rodar(() => crm.sb.rpc("confirmar_pagamento", { pid: b.dataset.pagOk, p_pago_em: today(), p_forma: null }), "Recebimento confirmado. O painel do cliente já foi avisado.");
  else if (b.dataset.pagUndo) await rodar(() => crm.sb.rpc("desfazer_pagamento", { pid: b.dataset.pagUndo }), "Recebimento desfeito.");
  b.disabled = false;
});

window.addEventListener("crm:view", e => { if (e.detail === "financeiro") draw(); });
(async () => {
  try { await window.crmDbReady; } catch { }
  if (!window.crmSb) { loaded = true; err = "Sem conexão com o banco."; draw(); return; }
  await load();
  let t;
  const again = () => { clearTimeout(t); t = setTimeout(load, 400); };
  const ch = window.crmSb.channel("rt-financeiro").on("postgres_changes", { event: "*", schema: "public", table: "pagamentos" }, again);
  if (!semTabela) ch.on("postgres_changes", { event: "*", schema: "public", table: "lancamentos" }, again);
  ch.subscribe();
})();
draw();
})();
