// Base da gestão WebCode: navegação, equipe, quem está logado e utilidades usadas pelos módulos.
// Menu: Hoje, Tarefas, Vendas (Funil, Roteiros), Clientes (Contratos, Revisões, Páginas), Empresa (Financeiro, Metas).
// Cada módulo (funil.js, inicio.js, tarefas.js, financeiro.js, metas.js, biblia.js, contratos.js, revisoes.js)
// desenha dentro do seu <main data-view> e escuta "crm:view" para saber quando aparece.
(() => {
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }; // dia local
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10); };
const brl = n => n == null || n === "" || isNaN(n) ? "–" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const brl0 = n => n == null || isNaN(n) ? "–" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const fmt = d => d ? String(d).slice(8, 10) + "/" + String(d).slice(5, 7) + "/" + String(d).slice(0, 4) : "";
const fmtCurto = d => d ? String(d).slice(8, 10) + "/" + String(d).slice(5, 7) : "";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesNome = ym => { const [y, m] = ym.split("-").map(Number); return MESES[m - 1] + " de " + y; };
const Mes = ym => mesNome(ym).replace(/^./, c => c.toUpperCase());
const quando = iso => { // "hoje", "amanhã", "ontem", "há 3 dias", "em 5 dias", senão a data
  if (!iso) return ""; const t = today(); const d = Math.round((new Date(iso.slice(0, 10) + "T12:00Z") - new Date(t + "T12:00Z")) / 864e5);
  return d === 0 ? "hoje" : d === 1 ? "amanhã" : d === -1 ? "ontem" : d < 0 && d > -15 ? `há ${-d} dias` : d > 0 && d < 15 ? `em ${d} dias` : fmtCurto(iso);
};
const waLink = (num, text) => { let d = String(num || "").replace(/\D/g, ""); if (!d) return ""; if (d.length <= 11) d = "55" + d; return `https://api.whatsapp.com/send/?phone=${d}${text ? "&text=" + encodeURIComponent(text) : ""}`; };

// Instagram: aceita "@perfil", "perfil" ou o link do perfil; devolve só o nome de usuário.
const ig = v => { let t = String(v || "").trim(); if (!t) return ""; const m = t.match(/instagram\.com\/([^/?#\s]+)/i); if (m) t = m[1]; t = t.replace(/^@+/, ""); return /^(p|reel|reels|stories|explore)$/i.test(t) ? "" : t.replace(/[^\w.]/g, "").slice(0, 30); };
const igLink = v => { const u = ig(v); return u ? "https://instagram.com/" + u : ""; };

// Funil v2: 6 etapas-chave; os marcos antigos viram etiquetas. Mesma regra do supabase/funil-v2.sql,
// aplicada também aqui para o CRM funcionar antes do SQL e com leads que agentes gravarem com nomes antigos.
const ETAPAS = ["Novo", "Em contato", "Reunião", "Proposta", "Fechado", "Perdido"];
const MARCOS = ["Site pronto", "Respondeu", "Viu o site", "Sem resposta"];
const DE_PARA = { "Coletado": ["Novo"], "Site gerado": ["Novo", "Site pronto"], "Abordado": ["Em contato"], "Respondeu": ["Em contato", "Respondeu"], "Viu o site": ["Em contato", "Respondeu", "Viu o site"], "Reunião marcada": ["Reunião"], "Proposta enviada": ["Proposta"], "Sem resposta": ["Perdido", "Sem resposta"] };
const normLead = l => {
  const [stage, ...add] = DE_PARA[l.stage] || [l.stage || "Novo"];
  const tags = Array.isArray(l.tags) ? [...l.tags] : [];
  for (const t of add) if (!tags.includes(t)) tags.push(t);
  if (/^https:\/\//.test(l.previewUrl || "") && !tags.includes("Site pronto")) tags.push("Site pronto");
  return { ...l, stage, tags };
};

// Cada tela pertence a uma das 5 seções do menu. As telas da mesma seção aparecem como abas no topo.
const VIEWS = {
  inicio: ["hoje", "Hoje", "Hoje", "O que pede atenção hoje e como a empresa está no mês."],
  tarefas: ["tarefas", "Tarefas", "Tarefas", "Tudo o que a equipe precisa fazer, de quem é, até quando e de qual projeto."],
  funil: ["vendas", "Funil", "Vendas", "Leads do primeiro contato ao fechamento. Arraste o cartão para mudar de etapa."],
  biblia: ["vendas", "Roteiros", "Vendas", "Roteiros, mensagens e respostas às objeções, prontos para copiar."],
  contratos: ["clientes", "Contratos", "Clientes", "Clientes fechados, mensalidades, renovação e acesso ao painel."],
  revisoes: ["clientes", "Revisões", "Clientes", "Pedidos de ajuste que os clientes fazem no painel e os créditos de cada um."],
  paginas: ["clientes", "Páginas", "Clientes", "Sites criados para os leads, acessos e estado de cada projeto."],
  financeiro: ["empresa", "Financeiro", "Empresa", "Entradas, saídas e o resultado de cada mês."],
  metas: ["empresa", "Metas", "Empresa", "Objetivos da equipe com o progresso calculado pelos dados do CRM."]
};
const COUNT_VIEW = { cTarefas: "tarefas", cContratos: "contratos", cRevisoes: "revisoes", cFunil: "funil" };
const counts = {};
const viewOf = () => { const v = location.hash.slice(1).split("/")[0]; return VIEWS[v] ? v : "inicio"; };

let toastT;
const crm = window.crm = {
  esc, today, addDays, addMonths, brl, brl0, fmt, fmtCurto, mesNome, Mes, quando, waLink, ig, igLink, ETAPAS, MARCOS, normLead,
  sb: null, me: null, equipe: [], leads: [], view: viewOf(),
  nomeDe(uid) { return crm.equipe.find(e => e.user_id === uid)?.nome || ""; },
  primeiro(nome) { return String(nome || "").trim().split(/\s+/)[0] || ""; },
  toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 3200); },
  count(id, n) { counts[COUNT_VIEW[id] || id] = n || 0; pintarContagens(); },
  go(hash) { if (location.hash === "#" + hash) window.dispatchEvent(new HashChangeEvent("hashchange")); else location.hash = hash; },
  semTabela(error) { return error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message || "")); },
  pedirSql: arquivo => `<div class="warnbox">Esta parte ainda não foi ligada no banco. Rode <b>supabase/${esc(arquivo)}</b> no SQL Editor do Supabase do CRM e recarregue a página.</div>`
};

function pintarContagens() {
  const porGrupo = {};
  for (const [v, n] of Object.entries(counts)) if (VIEWS[v]) porGrupo[VIEWS[v][0]] = (porGrupo[VIEWS[v][0]] || 0) + n;
  document.querySelectorAll("#nav [data-c]").forEach(el => { const n = porGrupo[el.dataset.c]; el.textContent = n ? String(n) : ""; });
  document.querySelectorAll("#sub [data-c]").forEach(el => { const n = counts[el.dataset.c]; el.textContent = n ? String(n) : ""; });
}

function route() {
  const v = crm.view = viewOf();
  const [g, aba, secao, sub] = VIEWS[v];
  document.querySelectorAll("main[data-view]").forEach(m => { m.hidden = m.dataset.view !== v; });
  document.querySelectorAll("#nav a").forEach(a => a.setAttribute("aria-current", a.dataset.g === g ? "page" : "false"));
  const irmas = Object.entries(VIEWS).filter(([, x]) => x[0] === g);
  const nav = $("#sub");
  nav.hidden = irmas.length < 2;
  nav.innerHTML = irmas.map(([k, x]) => `<a href="#${k}" aria-current="${k === v ? "page" : "false"}">${esc(x[1])}<b class="count" data-c="${k}"></b></a>`).join("");
  $("#pgT").textContent = secao; $("#pgS").textContent = sub; $("#pgA").innerHTML = "";
  document.title = (irmas.length > 1 ? aba + " · " : "") + secao + " · WebCode";
  pintarContagens();
  window.dispatchEvent(new CustomEvent("crm:view", { detail: v }));
  // O hash tem o mesmo nome do <main>; sem isto o navegador rola até ele e esconde o título da página.
  if (!location.hash.includes("/")) requestAnimationFrame(() => scrollTo(0, 0));
}
window.addEventListener("load", () => { if (!location.hash.includes("/")) scrollTo(0, 0); });
window.addEventListener("hashchange", route);
route();

// Leads chegam do funil.js; guardo aqui para o Início e as Metas.
window.addEventListener("crm:leads", e => { crm.leads = e.detail || []; });

$("#sair").onclick = async () => { if (crm.sb) await crm.sb.auth.signOut(); location.reload(); };

(async () => {
  try { await window.crmDbReady; } catch { }
  const sb = crm.sb = window.crmSb || null;
  if (!sb) { $("#meNome").textContent = "Sem conexão"; return; }
  const { data: u } = await sb.auth.getUser();
  const uid = u?.user?.id;
  const { data, error } = await sb.rpc("equipe_lista");
  if (!error && data) crm.equipe = data;
  else { const r = await sb.from("equipe").select("user_id,nome"); crm.equipe = r.data || []; } // antes do gestao.sql: só a própria linha
  const nome = crm.nomeDe(uid) || u?.user?.email || "";
  crm.me = { id: uid, nome, email: u?.user?.email || "" };
  $("#meNome").textContent = crm.primeiro(nome) || "Você";
  $("#meAv").textContent = (crm.primeiro(nome)[0] || "?").toUpperCase();
  window.dispatchEvent(new CustomEvent("crm:equipe", { detail: crm.equipe }));
})();
})();
