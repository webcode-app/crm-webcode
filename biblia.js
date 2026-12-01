// Bíblia Comercial: roteiros, mensagens e objeções do time, editáveis e copiáveis.
// Os textos ficam no Supabase (tabela "biblia", só para a equipe). Aqui fica só a estrutura.
(() => {
const SECTIONS = [
  ["uso", "Como usar", "Regras de ouro e como os campos se preenchem."],
  ["oferta", "Oferta e preços", "O que vendemos e por quê. Preço só na reunião."],
  ["qualif", "Qualificação", "Quem é lead A/B e o que perguntar."],
  ["call", "Cold call", "Roteiro da ligação, etapa por etapa. Objetivo: link enviado + 15 min marcados."],
  ["whats", "WhatsApp e Instagram", "Primeira mensagem, respostas e confirmação."],
  ["email", "E-mail", "Canal de apoio, quando o lead só tem e-mail ou pede."],
  ["follow", "Follow-up", "Cadência de 14 dias e mensagens de cada dia."],
  ["obj", "Objeções", "Objeção → o que está por trás → resposta."],
  ["nicho", "Por nicho", "Ângulos e ganchos de solar, arquitetura/marcenaria e personal."],
  ["reuniao", "Reunião e fechamento", "Dois contra um: preparação, roteiro, oferta e proposta."],
  ["tom", "Voz e erros comuns", "Como a WebCode fala e o que nunca fazer."],
  ["escala", "Escalonamento e CRM", "Quando chamar o Rafael e o que registrar."]
];
const KINDS = { fala: "Fala", whatsapp: "WhatsApp", email: "E-mail", objecao: "Objeção", nota: "Referência" };
const NICHES = { "": "Todos os nichos", solar: "Energia solar", arquitetura: "Arquitetura e marcenaria", personal: "Personal e estúdio" };

const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let db = null, blocks = [], leads = [], loaded = false, editing = null, delArm = null, q = "", niche = "", leadId = "", sec = "";
let me = localStorage.getItem("biblia-me") || "";

const css = document.createElement("style");
css.textContent = `
#biblia{padding:0 max(4vw,16px) 48px}
#biblia[hidden]{display:none}
.bb-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:14px 0;position:sticky;top:0;z-index:5;background:var(--bg)}
.bb-bar #bbQ{flex:1 1 220px}
.bb-bar label{display:flex;align-items:center;gap:6px;font-size:14px;color:var(--mute)}
.bb-bar #bbMe{width:120px}
.bb-wrap{display:grid;grid-template-columns:220px minmax(0,1fr);gap:24px;align-items:start}
.bb-toc{position:sticky;top:76px;display:flex;flex-direction:column;gap:2px;max-height:calc(100vh - 96px);overflow-y:auto}
.bb-toc a{color:var(--ink);text-decoration:none;padding:6px 10px;border-radius:8px;font-size:14px;display:flex;justify-content:space-between;gap:8px}
.bb-toc a:hover{background:var(--panel)}
.bb-toc a span{color:var(--mute)}
.bb-sec{margin:8px 0 28px;scroll-margin-top:80px}
.bb-sec>h2{font-size:22px;display:flex;align-items:center;gap:10px}
.bb-sec>h2 small{font:400 13px "Red Hat Text",sans-serif;color:var(--mute)}
.bb-sec>p{color:var(--mute);margin:4px 0 12px;font-size:14px}
.bb-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:10px}
.bb-card h3{font-size:17px;margin-bottom:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.bb-card .tags{display:flex;gap:6px;flex-wrap:wrap;font-size:12px}
.bb-k-whatsapp{background:#0a7a4b!important;border-color:#0a7a4b!important;color:#fff}
.bb-k-objecao{background:var(--acc)!important;border-color:var(--acc)!important;color:#fff}
.bb-behind{font-size:14px;margin:4px 0 8px;color:var(--mute)}
.bb-behind b{color:var(--ink)}
.bb-text{white-space:pre-wrap;background:var(--bg);border-radius:10px;padding:12px 14px;margin:8px 0;line-height:1.55;overflow-wrap:anywhere}
.bb-card.nota .bb-text{background:none;padding:0 2px}
.bb-ph{background:light-dark(#fff1b8,#5a4a00);border-radius:4px;padding:0 3px}
.bb-fill{background:light-dark(#d9f5e7,#0f3d2a);border-radius:4px;padding:0 3px}
.bb-tip{font-size:13px;color:var(--mute);margin:4px 0 8px}
.bb-act{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bb-act a.wa{display:inline-flex;align-items:center;min-height:40px;padding:8px 14px;border-radius:8px;background:#0a7a4b;color:#fff;text-decoration:none;font-weight:600}
.bb-act .who{margin-left:auto;font-size:12px;color:var(--mute)}
.bb-edit{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px}
.bb-edit label{display:flex;flex-direction:column;font-size:13px;color:var(--mute);gap:3px}
.bb-edit label.w{grid-column:1/-1}
.bb-edit textarea{min-height:160px;color:var(--ink)}
.bb-edit input,.bb-edit select{color:var(--ink)}
.bb-msg{font-size:13px;color:var(--mute)}
.topnav{display:flex;gap:6px;margin-top:14px;flex-wrap:wrap}
.topnav a{color:#fff;text-decoration:none;padding:7px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);font-weight:600;font-size:14px}
.topnav a[aria-current=page]{background:#fff;color:var(--band)}
@media(max-width:800px){.bb-wrap{grid-template-columns:1fr}.bb-toc{position:static;flex-direction:row;flex-wrap:wrap;max-height:none}.bb-toc a{border:1px solid var(--line);background:var(--panel)}.bb-toc a span{display:none}.bb-bar{position:static}.bb-edit{grid-template-columns:1fr}}
`;
document.head.appendChild(css);

// ---- campos preenchidos com o lead ----
function vars() {
  const l = leads.find(x => x.id === leadId) || {};
  const first = String(l.owner || "").trim().split(/\s+/)[0] || "";
  const r = l.rating == null || l.rating === "" ? "" : Number(l.rating).toFixed(1).replace(".", ",");
  return {
    "nome": first, "negócio": l.name || "", "negocio": l.name || "", "nicho": String(l.niche || "").toLowerCase(),
    "cidade": l.city || "", "bairro": l.neighborhood || "", "nota": r,
    "avaliações": l.reviewsCount != null && l.reviewsCount !== "" ? String(l.reviewsCount) : "",
    "avaliacoes": l.reviewsCount != null && l.reviewsCount !== "" ? String(l.reviewsCount) : "",
    "link": l.previewUrl || "", "eu": me
  };
}
function fillText(t) { const v = vars(); return String(t || "").replace(/\[([^\]\n]{1,40})\]/g, (m, k) => v[k.toLowerCase()] ? v[k.toLowerCase()] : m); }
function fillHtml(t) {
  const v = vars();
  return esc(t).replace(/\[([^\]\n]{1,40})\]/g, (m, k) => {
    const val = v[k.toLowerCase().replace(/&amp;/g, "&")];
    return val ? `<span class="bb-fill" title="[${k}]">${esc(val)}</span>` : `<span class="bb-ph">${m}</span>`;
  });
}
function waUrl(text) {
  const l = leads.find(x => x.id === leadId);
  let n = String(l?.whatsapp || "").replace(/\D/g, "");
  if (!n) return "";
  if (n.length <= 11) n = "55" + n;
  return `https://api.whatsapp.com/send/?phone=${n}&text=${encodeURIComponent(text)}`;
}

// ---- tela ----
function shell() {
  const root = $("#biblia");
  const leadOpts = [...leads].filter(l => l.priority !== "Descartar").sort((a, b) => String(a.name).localeCompare(String(b.name), "pt"))
    .map(l => `<option value="${esc(l.id)}" ${l.id === leadId ? "selected" : ""}>${esc(l.name)} · ${esc(l.city || "")}${l.stage ? " · " + esc(l.stage) : ""}</option>`).join("");
  root.innerHTML = `<div class="bb-bar">
    <input id="bbQ" type="search" placeholder="Buscar na Bíblia (ex.: preço, Instagram, golpe)" aria-label="Buscar na Bíblia" value="${esc(q)}">
    <select id="bbNiche" aria-label="Nicho">${Object.entries(NICHES).map(([k, t]) => `<option value="${k}" ${k === niche ? "selected" : ""}>${t}</option>`).join("")}</select>
    <select id="bbLead" aria-label="Preencher com lead"><option value="">Preencher com lead…</option>${leadOpts}</select>
    <label>Quem fala <input id="bbMe" value="${esc(me)}" placeholder="Seu nome" aria-label="Quem fala"></label>
    <button class="pri" id="bbNew">Novo bloco</button>
  </div><div class="status" id="bbStatus" style="padding:0 0 8px"></div><div class="bb-wrap"><nav class="bb-toc" id="bbToc" aria-label="Seções"></nav><div id="bbBody"></div></div>`;
  body();
}
function visible() {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return blocks.filter(b => (!niche || !b.niche || b.niche === niche) &&
    (!words.length || words.every(w => [b.title, b.text, b.behind, b.tip].join(" ").toLowerCase().includes(w))))
    .sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.title).localeCompare(String(b.title)));
}
function cardHtml(b) {
  if (editing === b.id) return editHtml(b);
  const wa = b.kind === "whatsapp" || b.kind === "objecao" ? waUrl(fillText(b.text)) : "";
  return `<article class="bb-card ${esc(b.kind)}" data-b="${esc(b.id)}">
    <h3>${esc(b.title)} <span class="tags"><span class="tag bb-k-${esc(b.kind)}">${esc(KINDS[b.kind] || b.kind)}</span>${b.niche ? `<span class="tag">${esc(NICHES[b.niche] || b.niche)}</span>` : ""}</span></h3>
    ${b.behind ? `<div class="bb-behind"><b>O que está por trás:</b> ${esc(b.behind)}</div>` : ""}
    <div class="bb-text">${b.section === "uso" ? esc(b.text) : fillHtml(b.text)}</div>
    ${b.tip ? `<div class="bb-tip">💡 ${esc(b.tip)}</div>` : ""}
    <div class="bb-act"><button data-a="copy">Copiar</button>${wa ? `<a class="wa" href="${esc(wa)}" target="_blank" rel="noopener">Abrir no WhatsApp do lead</a>` : ""}<button data-a="edit">Editar</button>
    <span class="who">${b.updatedBy ? "Editado por " + esc(b.updatedBy) : ""}${b.updatedAt ? " em " + esc(String(b.updatedAt).slice(8, 10) + "/" + String(b.updatedAt).slice(5, 7)) : ""}</span></div>
  </article>`;
}
function editHtml(b) {
  return `<article class="bb-card" data-b="${esc(b.id)}"><div class="bb-edit">
    <label class="w">Título<input data-f="title" value="${esc(b.title)}"></label>
    <label>Seção<select data-f="section">${SECTIONS.map(([k, t]) => `<option value="${k}" ${k === b.section ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label>Tipo<select data-f="kind">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}" ${k === b.kind ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label>Nicho<select data-f="niche">${Object.entries(NICHES).map(([k, t]) => `<option value="${k}" ${k === (b.niche || "") ? "selected" : ""}>${k ? t : "Vale para todos"}</option>`).join("")}</select></label>
    <label>Ordem na seção<input data-f="order" type="number" value="${esc(b.order ?? 100)}"></label>
    <label class="w">Texto (use [nome], [negócio], [nicho], [cidade], [bairro], [nota], [avaliações], [link], [eu])<textarea data-f="text">${esc(b.text)}</textarea></label>
    <label class="w">O que está por trás (só para objeções, opcional)<input data-f="behind" value="${esc(b.behind)}"></label>
    <label class="w">Dica de uso (opcional)<input data-f="tip" value="${esc(b.tip)}"></label>
  </div><div class="bb-act" style="margin-top:10px"><button class="pri" data-a="save">Salvar</button><button data-a="cancel">Cancelar</button>${b._new ? "" : `<button data-a="del">${delArm === b.id ? "Confirmar exclusão" : "Excluir"}</button>`}<span class="bb-msg" id="bbMsg"></span></div></article>`;
}
function body() {
  if (!$("#bbBody")) return;
  const list = visible();
  if (editing && editing.startsWith("novo-") && !blocks.find(b => b.id === editing)) editing = null;
  $("#bbToc").innerHTML = SECTIONS.map(([k, t]) => { const n = list.filter(b => b.section === k).length; return `<a href="#biblia/${k}" data-s="${k}">${t}<span>${n}</span></a>`; }).join("");
  $("#bbStatus").textContent = !db ? "Conectando ao banco…" : !loaded ? "Carregando a Bíblia…" : !blocks.length ? "A Bíblia ainda está vazia. Rode supabase/biblia-seed.sql ou crie um bloco." : q && !list.length ? "Nada encontrado com essa busca." : leadId ? "Campos em verde vieram do lead. Os amarelos você completa." : "Escolha um lead em \"Preencher com lead\" para preencher os campos entre colchetes.";
  $("#bbBody").innerHTML = SECTIONS.map(([k, t, d]) => {
    const its = list.filter(b => b.section === k);
    if (!its.length && (q || niche)) return "";
    return `<section class="bb-sec" id="bb-${k}"><h2>${t} <small>${its.length} ${its.length === 1 ? "bloco" : "blocos"}</small></h2><p>${d}</p>${its.map(cardHtml).join("")}</section>`;
  }).join("");
}

// ---- ações ----
document.addEventListener("input", e => {
  if (e.target.id === "bbQ") { q = e.target.value; body(); }
  if (e.target.id === "bbMe") { me = e.target.value; localStorage.setItem("biblia-me", me); body(); }
});
document.addEventListener("change", e => {
  if (e.target.id === "bbNiche") { niche = e.target.value; body(); }
  if (e.target.id === "bbLead") {
    leadId = e.target.value;
    const l = leads.find(x => x.id === leadId);
    if (l && !niche && l.template && NICHES[l.template]) { niche = l.template; $("#bbNiche").value = niche; }
    body();
  }
});
document.addEventListener("click", async e => {
  if (e.target.id === "bbNew") {
    const id = "novo-" + Date.now().toString(36);
    blocks.push({ id, _new: true, section: (sec || "call"), kind: "fala", niche: "", order: 999, title: "", text: "", behind: "", tip: "" });
    editing = id; q = ""; $("#bbQ").value = ""; body();
    document.querySelector(`[data-b="${id}"]`)?.scrollIntoView({ block: "center" });
    document.querySelector(`[data-b="${id}"] [data-f=title]`)?.focus();
    return;
  }
  const a = e.target.closest("[data-a]"); if (!a || !a.closest("#biblia")) return;
  const card = a.closest("[data-b]"); const b = blocks.find(x => x.id === card?.dataset.b); if (!b) return;
  const act = a.dataset.a;
  if (act === "copy") {
    try { await navigator.clipboard.writeText(b.section === "uso" ? b.text : fillText(b.text)); a.textContent = "Copiado ✓"; } catch { a.textContent = "Selecione e copie à mão"; }
    setTimeout(() => { a.textContent = "Copiar"; }, 1600);
  }
  if (act === "edit") { editing = b.id; delArm = null; body(); card.scrollIntoView({ block: "nearest" }); }
  if (act === "cancel") { if (b._new) blocks = blocks.filter(x => x !== b); editing = null; delArm = null; body(); }
  if (act === "del") {
    if (delArm !== b.id) { delArm = b.id; body(); return; }
    try { await db.doc("biblia/" + b.id).delete(); blocks = blocks.filter(x => x !== b); editing = null; delArm = null; body(); }
    catch (err) { $("#bbMsg").textContent = "Não excluiu (" + (err?.code || "erro") + ")."; }
  }
  if (act === "save") {
    const d = {};
    card.querySelectorAll("[data-f]").forEach(el => { d[el.dataset.f] = el.type === "number" ? (el.value === "" ? 100 : +el.value) : el.value.trim(); });
    if (!d.title || !d.text) { $("#bbMsg").textContent = "Preencha título e texto."; return; }
    const id = b._new ? d.section + "-" + Date.now().toString(36) : b.id;
    const data = { ...d, updatedAt: new Date().toISOString(), updatedBy: me || "equipe" };
    $("#bbMsg").textContent = "Salvando…";
    try {
      await db.doc("biblia/" + id).set(data);
      blocks = blocks.filter(x => x !== b && x.id !== id); blocks.push({ ...data, id });
      editing = null; body();
    } catch (err) { $("#bbMsg").textContent = "Não salvou (" + (err?.code || "erro") + "). Tente de novo."; }
  }
});
document.addEventListener("click", e => {
  const t = e.target.closest(".bb-toc a"); if (!t) return;
  e.preventDefault(); sec = t.dataset.s;
  history.replaceState(null, "", "#biblia/" + sec);
  document.getElementById("bb-" + sec)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});

// ---- navegação entre Leads e Bíblia ----
function route() {
  const on = location.hash.startsWith("#biblia");
  document.body.classList.toggle("on-biblia", on);
  $("#biblia").hidden = !on;
  const v = on ? "biblia" : location.hash.startsWith("#contratos") ? "contratos" : "leads";
  document.querySelectorAll(".topnav a").forEach(a => a.setAttribute("aria-current", a.dataset.v === v ? "page" : "false"));
  if (v !== "contratos") document.title = on ? "Bíblia Comercial · CRM WebCode" : "CRM de leads WebCode";
  if (on && !$("#bbBody")) shell();
  if (on) { const s = location.hash.split("/")[1]; if (s) setTimeout(() => document.getElementById("bb-" + s)?.scrollIntoView(), 50); }
}
window.addEventListener("hashchange", route);
window.addEventListener("crm:leads", e => {
  leads = e.detail || [];
  if (!$("#bbLead")) return;
  const keepFocus = document.activeElement?.id;
  if (editing) return; // não redesenha no meio de uma edição
  shell(); if (keepFocus) document.getElementById(keepFocus)?.focus();
});
route();

(async () => {
  try { db = await window.crmDbReady; } catch { db = null; }
  if (!db) { body(); return; }
  db.collection("biblia").onSnapshot(s => {
    loaded = true;
    const novos = blocks.filter(b => b._new);
    blocks = [...s.docs.map(d => ({ ...d.data(), id: d.id })), ...novos];
    if (!editing) body();
  }, err => { loaded = true; if ($("#bbStatus")) $("#bbStatus").textContent = "Erro ao carregar a Bíblia (" + (err?.code || "erro") + ")."; });
})();
})();
