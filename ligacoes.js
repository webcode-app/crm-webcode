// Ligações no card do lead: anotações (salvam sozinhas, com data e autor) e gravação do microfone.
// Tabelas ligacao_notas e gravacoes + bucket privado "ligacoes" (supabase/ligacoes.sql).
// O funil chama crm.ligacoes.mount(elemento, lead) na aba "Ligação" do painel do lead.
//
// Gravação: MediaRecorder entrega um pedaço a cada PARTE_MS; cada pedaço sobe na hora para
// <lead>/<id>/partes/00001.<ext>. Se a aba fechar, fica tudo até o último pedaço e o botão
// "Recuperar áudio" junta as partes depois. Ao parar, o navegador junta tudo em <lead>/<id>/ligacao.<ext>
// (um arquivo só, fácil de baixar e transcrever) e apaga as partes.
(() => {
const crm = window.crm;
const { esc } = crm;
const BUCKET = "ligacoes", PARTE_MS = 10000, BITRATE = 32000;
const sb = () => crm.sb;
const st = () => sb().storage.from(BUCKET);
const keyLead = id => String(id).replace(/[^A-Za-z0-9_-]/g, "_");
const pad = n => String(n).padStart(5, "0");
const mmss = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
const dataHora = iso => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const hora = d => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const mb = b => b >= 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
const eu = () => crm.me?.nome || "";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const faltaSql = e => crm.semTabela(e) || /bucket not found/i.test(e?.message || "");

function formato() {
  const tipos = ["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm", "audio/aac"];
  return tipos.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || "";
}
const extDe = mime => /mp4|aac|m4a/.test(mime) ? "m4a" : /ogg/.test(mime) ? "ogg" : "webm";
const baseMime = mime => (mime || "audio/webm").split(";")[0].replace(/^video\//, "audio/");

// ---------------------------------------------------------------------------------------------
// Estado: uma gravação por vez (continua se o painel fechar ou trocar de tela) e um rascunho de anotação por lead.
let rec = null;          // gravação em andamento
let box = null, lead = null; // onde está desenhado agora
const notas = {}, gravs = {}, carregado = {}, erroSql = {};
const edits = {};        // leadId -> { id, texto, estado, t, fila }
const finais = {};       // gravacaoId -> Blob final que não subiu (tentar de novo sem perder)
let armado = null;       // id aguardando confirmação de exclusão

// ---------------------------------------------------------------------------------------------
// Barra fixa enquanto grava (aparece em qualquer tela)
const barra = document.createElement("div");
barra.id = "recBar"; barra.hidden = true; barra.setAttribute("role", "region"); barra.setAttribute("aria-label", "Gravação em andamento");
document.body.appendChild(barra);
barra.addEventListener("click", e => {
  const a = e.target.closest("[data-rec]")?.dataset.rec;
  if (a === "abrir" && rec) crm.openLead?.(rec.leadId, "ligacao");
  else if (a) acao(a);
});

function segundos() { if (!rec) return 0; return (rec.acumulado + (rec.desde ? Date.now() - rec.desde : 0)) / 1000; }
function pintarRelogio() {
  const t = mmss(segundos());
  document.querySelectorAll("[data-relogio]").forEach(el => { el.textContent = t; });
}
function desenharBarra() {
  if (!rec) { barra.hidden = true; barra.innerHTML = ""; return; }
  const aqui = box && lead?.id === rec.leadId && document.body.contains(box);
  barra.hidden = !!aqui;
  if (aqui) return;
  barra.innerHTML = `<span class="rec-dot ${rec.pausado ? "pausa" : ""}" aria-hidden="true"></span><button class="ghost sm" data-rec="abrir">${rec.pausado ? "Pausada" : "Gravando"} · ${esc(rec.leadNome)}</button><b data-relogio class="num">${mmss(segundos())}</b>${rec.parando ? `<span class="note" style="color:inherit">Salvando…</span>` : `<button class="sm" data-rec="${rec.pausado ? "continuar" : "pausar"}">${rec.pausado ? "Continuar" : "Pausar"}</button><button class="sm pri" data-rec="parar">Parar e salvar</button>`}`;
}

// ---------------------------------------------------------------------------------------------
// Banco
async function carregar(id) {
  const [n, g] = await Promise.all([
    sb().from("ligacao_notas").select("*").eq("lead_id", id).order("criado_em", { ascending: false }),
    sb().from("gravacoes").select("*").eq("lead_id", id).order("criado_em", { ascending: false })
  ]);
  const e = n.error || g.error;
  if (e) { erroSql[id] = faltaSql(e) ? "sql" : (e.code || "erro"); carregado[id] = true; return; }
  erroSql[id] = null;
  notas[id] = n.data; gravs[id] = g.data; carregado[id] = true;
  // Links assinados (1 h) para ouvir as gravações prontas
  const prontas = g.data.filter(x => x.status === "pronta" && x.caminho);
  if (prontas.length) {
    const { data } = await st().createSignedUrls(prontas.map(x => x.caminho), 3600);
    (data || []).forEach((u, i) => { if (u?.signedUrl) prontas[i]._url = u.signedUrl; });
  }
}
async function recarregar(id) { await carregar(id); if (lead?.id === id) desenhar(); }

// ---------------------------------------------------------------------------------------------
// Anotações: salvam sozinhas 0,8 s depois de parar de digitar
function edicao(id) { return edits[id] ||= { id: null, texto: "", estado: "", fila: Promise.resolve() }; }
function salvarNota(leadId, agora) {
  const ed = edicao(leadId);
  clearTimeout(ed.t);
  const run = () => { ed.fila = ed.fila.then(() => gravarNota(leadId)).catch(() => { }); return ed.fila; };
  if (agora) return run();
  ed.t = setTimeout(run, 800);
}
async function gravarNota(leadId) {
  const ed = edicao(leadId);
  const texto = ed.texto;
  if (!ed.id && !texto.trim()) return;
  if (ed.salvo === texto && ed.id) return;
  estadoNota(leadId, "Salvando…");
  const agora = new Date().toISOString();
  let error;
  if (!ed.id) {
    const id = crypto.randomUUID();
    ({ error } = await sb().from("ligacao_notas").insert({ id, lead_id: leadId, texto, autor_nome: eu(), gravacao_id: rec?.leadId === leadId ? rec.id : null }));
    if (!error) { ed.id = id; (notas[leadId] ||= []).unshift({ id, lead_id: leadId, texto, autor: crm.me?.id, autor_nome: eu(), criado_em: agora, atualizado_em: agora }); }
  } else {
    ({ error } = await sb().from("ligacao_notas").update({ texto, atualizado_em: agora }).eq("id", ed.id));
    const n = (notas[leadId] || []).find(x => x.id === ed.id); if (n && !error) { n.texto = texto; n.atualizado_em = agora; }
  }
  if (error) {
    estadoNota(leadId, faltaSql(error) ? "Falta rodar o ligacoes.sql no Supabase." : "Sem conexão. Tentando de novo…", true);
    if (!faltaSql(error)) { await sleep(4000); if (edicao(leadId).texto === texto) salvarNota(leadId, false); }
    return;
  }
  ed.salvo = texto;
  estadoNota(leadId, "Salvo às " + hora(new Date()));
  if (lead?.id === leadId) desenharNotas();
}
function estadoNota(leadId, txt, erro) {
  const ed = edicao(leadId); ed.estado = txt; ed.erro = !!erro;
  if (lead?.id === leadId && box) { const el = box.querySelector("#lgEstado"); if (el) { el.textContent = txt; el.classList.toggle("lg-err", !!erro); } }
}
async function novaNota(leadId) {
  await salvarNota(leadId, true);
  edits[leadId] = { id: null, texto: "", estado: "", fila: Promise.resolve() };
  desenhar(); box?.querySelector("#lgTexto")?.focus();
}
async function editarNota(leadId, id) {
  await salvarNota(leadId, true);
  const n = (notas[leadId] || []).find(x => x.id === id); if (!n) return;
  edits[leadId] = { id, texto: n.texto, salvo: n.texto, estado: "Editando a anotação de " + dataHora(n.criado_em), fila: Promise.resolve() };
  desenhar(); const t = box?.querySelector("#lgTexto"); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
}
async function apagarNota(leadId, id) {
  const { error } = await sb().from("ligacao_notas").delete().eq("id", id);
  if (error) { crm.toast("Não apagou a anotação (" + (error.code || "erro") + ")."); return; }
  notas[leadId] = (notas[leadId] || []).filter(x => x.id !== id);
  if (edits[leadId]?.id === id) edits[leadId] = { id: null, texto: "", estado: "", fila: Promise.resolve() };
  desenhar();
}

// ---------------------------------------------------------------------------------------------
// Gravação
function avisoMic(e) {
  const n = e?.name || "";
  if (n === "NotAllowedError" || n === "SecurityError") return "O navegador bloqueou o microfone. Clique no cadeado ao lado do endereço do site, permita o microfone e tente de novo.";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "Nenhum microfone encontrado neste aparelho.";
  if (n === "NotReadableError" || n === "AbortError") return "O microfone está ocupado por outro app (no celular, a própria ligação costuma prender o microfone). Grave pelo computador com o celular no viva-voz.";
  return "Não foi possível usar o microfone (" + (n || e?.message || "erro") + ").";
}

async function iniciar(l) {
  if (rec) { crm.toast("Já existe uma gravação em andamento."); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { crm.toast("Este navegador não grava áudio. Use o Chrome, Edge, Firefox ou Safari atualizado."); return; }
  let stream;
  try {
    // Sem cancelamento de eco e sem supressão de ruído: a voz do lead sai pelo viva-voz do celular e
    // esses filtros (feitos para chamadas) costumam cortá-la. O ganho automático ajuda com a distância.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
  } catch (e) { setMsg(avisoMic(e), true); desenhar(); return; }
  const tipo = formato();
  let mr;
  try { mr = new MediaRecorder(stream, tipo ? { mimeType: tipo, audioBitsPerSecond: BITRATE } : { audioBitsPerSecond: BITRATE }); }
  catch { mr = new MediaRecorder(stream); }
  const mime = baseMime(mr.mimeType || tipo), ext = extDe(mr.mimeType || tipo);
  const id = crypto.randomUUID();
  const { error } = await sb().from("gravacoes").insert({ id, lead_id: l.id, mime, ext, autor_nome: eu() });
  if (error) { stream.getTracks().forEach(t => t.stop()); setMsg(faltaSql(error) ? "Falta rodar o supabase/ligacoes.sql no Supabase do CRM." : "Não consegui criar a gravação (" + (error.code || "erro") + ").", true); desenhar(); return; }
  rec = { id, leadId: l.id, leadNome: l.name || l.id, pasta: keyLead(l.id) + "/" + id, mr, stream, mime, ext, pedacos: [], n: 0, enviados: 0, bytes: 0, fila: Promise.resolve(), acumulado: 0, desde: Date.now(), pausado: false, parando: false, falhas: 0 };
  (gravs[l.id] ||= []).unshift({ id, lead_id: l.id, status: "gravando", mime, ext, partes: 0, duracao_s: 0, tamanho: 0, autor_nome: eu(), criado_em: new Date().toISOString(), _aqui: true });
  mr.ondataavailable = ev => { if (ev.data?.size) enviarParte(ev.data); };
  mr.onstop = () => finalizar();
  mr.onerror = () => { setMsg("A gravação parou por um erro do navegador. O que já foi gravado será salvo.", true); parar(); };
  stream.getAudioTracks().forEach(t => t.addEventListener("ended", () => { if (rec && !rec.parando) { setMsg("O microfone foi desligado (outra ligação ou app usou o microfone). O que já foi gravado foi salvo.", true); parar(); } }));
  mr.start(PARTE_MS);
  rec.tique = setInterval(() => { pintarRelogio(); }, 500);
  travarTela();
  setMsg("");
  desenhar(); desenharBarra();
}

function enviarParte(blob) {
  const r = rec; if (!r) return;
  r.pedacos.push(blob); r.bytes += blob.size;
  const n = ++r.n;
  r.fila = r.fila.then(async () => {
    for (let tentativa = 0; ; tentativa++) {
      const { error } = await st().upload(`${r.pasta}/partes/${pad(n)}.${r.ext}`, blob, { contentType: r.mime, upsert: true });
      if (!error) break;
      r.falhas++; setMsg("Sem conexão: o áudio continua gravando aqui e sobe quando a internet voltar.", true);
      if (tentativa > 2 && r.parando) return; // ao parar, o arquivo final leva tudo de qualquer jeito
      await sleep(Math.min(30000, 2000 * (tentativa + 1)));
    }
    r.enviados = n;
    if (r.falhas) { r.falhas = 0; setMsg(""); }
    await sb().from("gravacoes").update({ partes: n, duracao_s: Math.round(segundosDe(r)), tamanho: r.bytes, atualizado_em: new Date().toISOString() }).eq("id", r.id);
  });
}
const segundosDe = r => (r.acumulado + (r.desde ? Date.now() - r.desde : 0)) / 1000;

function acao(a) {
  if (!rec) return;
  if (a === "pausar" && rec.mr.state === "recording") { rec.mr.pause(); rec.acumulado += Date.now() - rec.desde; rec.desde = 0; rec.pausado = true; }
  else if (a === "continuar" && rec.mr.state === "paused") { rec.mr.resume(); rec.desde = Date.now(); rec.pausado = false; }
  else if (a === "parar") parar();
  desenhar(); desenharBarra(); pintarRelogio();
}
function parar() {
  if (!rec || rec.parando) return;
  if (rec.desde) { rec.acumulado += Date.now() - rec.desde; rec.desde = 0; }
  rec.parando = true;
  clearInterval(rec.tique);
  try { if (rec.mr.state !== "inactive") rec.mr.stop(); else finalizar(); } catch { finalizar(); }
  desenhar(); desenharBarra();
}
async function finalizar() {
  const r = rec; if (!r || r.fim) return; r.fim = true;
  r.stream.getTracks().forEach(t => t.stop());
  soltarTela();
  await sleep(50); // o último ondataavailable chega junto com o onstop
  await Promise.race([r.fila, sleep(15000)]);
  const dur = Math.round(r.acumulado / 1000);
  const blob = new Blob(r.pedacos, { type: r.mime });
  rec = null;
  desenharBarra();
  if (!blob.size) {
    await sb().from("gravacoes").delete().eq("id", r.id);
    gravs[r.leadId] = (gravs[r.leadId] || []).filter(x => x.id !== r.id);
    setMsg("Nada foi gravado.", true); desenhar(); return;
  }
  const ok = await subirFinal(r.leadId, r.id, r.pasta, blob, r.mime, r.ext, dur);
  if (ok) {
    crm.toast("Gravação salva (" + mmss(dur) + ").");
    crm.ligacaoNoHistorico?.(r.leadId, "Ligação gravada (" + mmss(dur) + ")");
  }
}
async function subirFinal(leadId, id, pasta, blob, mime, ext, dur) {
  const caminho = `${pasta}/ligacao.${ext}`;
  setMsg("Salvando a gravação…");
  const g = (gravs[leadId] || []).find(x => x.id === id); if (g) g._subindo = true;
  desenhar();
  let ok = false;
  for (let i = 0; i < 4 && !ok; i++) {
    const { error } = await st().upload(caminho, blob, { contentType: mime, upsert: true });
    if (!error) ok = true; else await sleep(2000 * (i + 1));
  }
  if (g) g._subindo = false;
  if (!ok) {
    finais[id] = { blob, mime, ext, dur, pasta };
    setMsg("Não consegui enviar o arquivo final. Clique em Tentar de novo (o áudio está guardado nesta aba; as partes já enviadas também estão salvas).", true);
    desenhar(); return false;
  }
  delete finais[id];
  await sb().from("gravacoes").update({ status: "pronta", caminho, mime, ext, duracao_s: dur, tamanho: blob.size, atualizado_em: new Date().toISOString() }).eq("id", id);
  // Apaga as partes (o arquivo final já tem tudo)
  const { data: ps } = await st().list(`${pasta}/partes`, { limit: 1000 });
  if (ps?.length) await st().remove(ps.map(p => `${pasta}/partes/${p.name}`));
  setMsg("");
  await recarregar(leadId);
  return true;
}
// Aba fechou no meio: junta as partes que chegaram
async function recuperar(leadId, id) {
  const g = (gravs[leadId] || []).find(x => x.id === id); if (!g) return;
  if (finais[id]) { const f = finais[id]; return subirFinal(leadId, id, f.pasta, f.blob, f.mime, f.ext, f.dur); }
  const pasta = keyLead(leadId) + "/" + id;
  setMsg("Juntando as partes da gravação…"); g._subindo = true; desenhar();
  const { data: ps, error } = await st().list(`${pasta}/partes`, { limit: 1000, sortBy: { column: "name", order: "asc" } });
  if (error) { g._subindo = false; setMsg("Não consegui ler as partes (" + (error.message || "erro") + ").", true); desenhar(); return; }
  if (!ps?.length) {
    await sb().from("gravacoes").delete().eq("id", id);
    gravs[leadId] = gravs[leadId].filter(x => x.id !== id); setMsg("Essa gravação não chegou a enviar nenhum trecho e foi removida.", true); desenhar(); return;
  }
  const blobs = [];
  for (const p of ps.sort((a, b) => a.name.localeCompare(b.name))) {
    const { data, error: e2 } = await st().download(`${pasta}/partes/${p.name}`);
    if (e2) { g._subindo = false; setMsg("Falhou ao baixar uma parte. Tente de novo.", true); desenhar(); return; }
    blobs.push(data);
  }
  const mime = g.mime || "audio/webm", ext = g.ext || extDe(mime);
  const dur = g.duracao_s || Math.round(ps.length * PARTE_MS / 1000);
  const ok = await subirFinal(leadId, id, pasta, new Blob(blobs, { type: mime }), mime, ext, dur);
  if (ok) crm.toast("Gravação recuperada (" + mmss(dur) + ").");
}
async function excluir(leadId, id) {
  const pasta = keyLead(leadId) + "/" + id;
  const [a, b] = await Promise.all([st().list(pasta, { limit: 1000 }), st().list(pasta + "/partes", { limit: 1000 })]);
  const paths = [...(a.data || []).filter(x => x.id).map(x => `${pasta}/${x.name}`), ...(b.data || []).map(x => `${pasta}/partes/${x.name}`)];
  if (paths.length) { const { error } = await st().remove(paths); if (error) { crm.toast("Não apagou o áudio (" + (error.message || "erro") + ")."); return; } }
  const { error } = await sb().from("gravacoes").delete().eq("id", id);
  if (error) { crm.toast("Não apagou a gravação (" + (error.code || "erro") + ")."); return; }
  delete finais[id];
  gravs[leadId] = (gravs[leadId] || []).filter(x => x.id !== id);
  crm.toast("Gravação excluída."); desenhar();
}
async function baixar(leadId, id) {
  const g = (gravs[leadId] || []).find(x => x.id === id); if (!g?.caminho) return;
  const d = new Date(g.criado_em), p = n => String(n).padStart(2, "0");
  const nome = `ligacao-${keyLead(leadId)}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}h${p(d.getMinutes())}.${g.ext || "webm"}`;
  const { data, error } = await st().createSignedUrl(g.caminho, 600, { download: nome });
  if (error || !data?.signedUrl) { crm.toast("Não gerou o link de download."); return; }
  const a = document.createElement("a"); a.href = data.signedUrl; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
}

// Tela acesa durante a gravação (no celular a tela apagando pode pausar o navegador)
let trava = null;
async function travarTela() { try { trava = await navigator.wakeLock?.request("screen"); } catch { } }
function soltarTela() { try { trava?.release(); } catch { } trava = null; }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && rec && !rec.parando) travarTela(); if (document.visibilityState === "hidden") for (const id of Object.keys(edits)) salvarNota(id, true); });
window.addEventListener("beforeunload", e => {
  for (const id of Object.keys(edits)) salvarNota(id, true);
  const notaPendente = Object.values(edits).some(ed => ed.texto && ed.texto !== ed.salvo);
  if (rec || Object.keys(finais).length || notaPendente) { e.preventDefault(); e.returnValue = ""; }
});

// ---------------------------------------------------------------------------------------------
// Desenho
let msg = "", msgErro = false;
function setMsg(t, erro) { msg = t; msgErro = !!erro; const el = box?.querySelector("#lgMsg"); if (el) { el.textContent = t; el.classList.toggle("lg-err", !!erro); el.hidden = !t; } }

function gravadorHtml(l) {
  const meu = rec && rec.leadId === l.id, outro = rec && !meu;
  let corpo;
  if (meu) {
    corpo = `<div class="lg-rec-on"><span class="rec-dot ${rec.pausado ? "pausa" : ""}" aria-hidden="true"></span><div><b>${rec.parando ? "Salvando a gravação…" : rec.pausado ? "Pausada" : "Gravando"}</b><span class="note">${rec.parando ? "Não feche esta aba." : "Pode trocar de aba ou fechar este painel: a gravação continua."}</span></div><b class="lg-relogio num" data-relogio>${mmss(segundos())}</b></div>
    ${rec.parando ? "" : `<div class="lg-btns"><button data-acao="${rec.pausado ? "continuar" : "pausar"}">${rec.pausado ? "Continuar" : "Pausar"}</button><button class="pri" data-acao="parar">Parar e salvar</button></div>`}`;
  } else if (outro) {
    corpo = `<p class="note" style="margin:0">Há uma gravação em andamento em <b>${esc(rec.leadNome)}</b>. Pare aquela antes de gravar outra.</p>`;
  } else {
    corpo = `<div class="lg-rec-off"><button class="pri" data-acao="gravar"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>Gravar ligação</button><span class="note">Coloque o celular no viva-voz perto deste aparelho. O áudio sobe em partes enquanto grava.</span></div>`;
  }
  return `<section class="lg-sec lg-rec" aria-label="Gravação">${corpo}<p class="lg-aviso">Lembre de avisar no começo: <i>“Essa ligação está sendo gravada para eu não perder nenhum detalhe, tudo bem?”</i></p><p class="note lg-msg ${msgErro ? "lg-err" : ""}" id="lgMsg" role="status" ${msg ? "" : "hidden"}>${esc(msg)}</p></section>`;
}
function notasHtml(l) {
  const ed = edicao(l.id);
  const lista = (notas[l.id] || []).filter(n => n.texto.trim() && n.id !== ed.id); // a que está no editor não se repete na lista
  return `<section class="lg-sec" aria-label="Anotações"><div class="lg-h"><h3>Anotações da ligação</h3><button class="sm ghost" data-acao="nova" ${ed.texto.trim() ? "" : "disabled"}>Nova anotação</button></div>
  <textarea id="lgTexto" rows="6" placeholder="Escreva enquanto fala: o que o lead contou, dores, valores, objeções, combinados…" aria-describedby="lgEstado">${esc(ed.texto)}</textarea>
  <div class="note lg-estado ${ed.erro ? "lg-err" : ""}" id="lgEstado" aria-live="polite">${esc(ed.estado || "Salva sozinha enquanto você digita.")}</div>
  ${lista.length ? `<ul class="lg-notas">${lista.map(n => `<li><div class="lg-meta"><span>${esc(dataHora(n.criado_em))}${n.autor_nome ? " · " + esc(crm.primeiro(n.autor_nome)) : ""}${n.gravacao_id ? " · durante gravação" : ""}</span>${`<span class="lg-acts"><button class="sm ghost" data-acao="editar" data-id="${esc(n.id)}">Editar</button><button class="sm ghost" data-acao="apagarNota" data-id="${esc(n.id)}">${armado === n.id ? "Confirmar" : "Apagar"}</button></span>`}</div><p>${esc(n.texto)}</p></li>`).join("")}</ul>` : ""}</section>`;
}
function gravsHtml(l) {
  const lista = (gravs[l.id] || []).filter(g => !(rec && rec.id === g.id));
  if (!lista.length) return "";
  return `<section class="lg-sec" aria-label="Gravações"><h3>Gravações</h3><ul class="lg-gravs">${lista.map(g => {
    const meta = `${esc(dataHora(g.criado_em))}${g.autor_nome ? " · " + esc(crm.primeiro(g.autor_nome)) : ""} · ${mmss(g.duracao_s)}${g.tamanho ? " · " + mb(g.tamanho) : ""}`;
    const del = `<button class="sm ghost" data-acao="excluir" data-id="${esc(g.id)}">${armado === g.id ? "Confirmar exclusão" : "Excluir"}</button>`;
    if (g.status === "pronta") return `<li><div class="lg-meta"><span>${meta}</span><span class="lg-acts"><button class="sm" data-acao="baixar" data-id="${esc(g.id)}">Baixar</button>${del}</span></div>${g._url ? `<audio controls preload="metadata" src="${esc(g._url)}" data-dur="${g.duracao_s}"></audio>` : `<p class="note">Carregando o áudio…</p>`}</li>`;
    if (!finais[g.id] && Date.now() - new Date(g.atualizado_em || g.criado_em) < 60000) return `<li><div class="lg-meta"><span>${meta}</span><span class="pill info">gravando em outro aparelho</span></div></li>`;
    return `<li><div class="lg-meta"><span>${meta}</span><span class="pill warn">${finais[g.id] ? "não enviada" : "interrompida"}</span></div><p class="note">${finais[g.id] ? "O arquivo final não subiu, mas o áudio está guardado nesta aba." : `A gravação parou antes de salvar (aba fechada ou sem internet). ${g.partes ? `Chegaram ${g.partes} trechos de ${PARTE_MS / 1000} s.` : ""}`}</p><div class="lg-btns">${g._subindo ? `<span class="note">Juntando…</span>` : `<button class="sm pri" data-acao="recuperar" data-id="${esc(g.id)}">${finais[g.id] ? "Tentar de novo" : "Recuperar áudio"}</button>`}${del}</div></li>`;
  }).join("")}</ul></section>`;
}
function desenharNotas() {
  if (!box || !lead) return;
  const s = box.querySelectorAll(".lg-sec")[1]; if (!s) return;
  const foco = document.activeElement?.id === "lgTexto", t = box.querySelector("#lgTexto"), a = t?.selectionStart, b = t?.selectionEnd;
  s.outerHTML = notasHtml(lead);
  if (foco) { const n = box.querySelector("#lgTexto"); n.focus(); n.setSelectionRange(a, b); }
}
function desenhar() {
  if (!box || !lead || !document.body.contains(box)) { desenharBarra(); return; }
  const l = lead;
  if (!carregado[l.id]) { box.innerHTML = `<div class="skel" style="width:60%"></div><div class="skel" style="width:85%"></div>`; return; }
  if (erroSql[l.id] === "sql") { box.innerHTML = crm.pedirSql("ligacoes.sql"); return; }
  if (erroSql[l.id]) { box.innerHTML = `<div class="warnbox">Não consegui carregar as ligações (${esc(erroSql[l.id])}). <button class="sm" data-acao="recarregar">Tentar de novo</button></div>`; return; }
  const foco = document.activeElement?.id === "lgTexto", t = box.querySelector("#lgTexto"), a = t?.selectionStart, b = t?.selectionEnd;
  // Players tocando não podem ser recriados no meio do áudio
  const tocando = [...box.querySelectorAll("audio")].some(x => !x.paused);
  if (tocando && box.querySelector(".lg-rec")) { box.querySelector(".lg-rec").outerHTML = gravadorHtml(l); desenharNotas(); desenharBarra(); return; }
  box.innerHTML = gravadorHtml(l) + notasHtml(l) + gravsHtml(l);
  if (foco) { const n = box.querySelector("#lgTexto"); n.focus(); n.setSelectionRange(a, b); }
  desenharBarra();
}

function ligar(el) {
  el.addEventListener("input", e => {
    if (e.target.id !== "lgTexto" || !lead) return;
    const ed = edicao(lead.id); ed.texto = e.target.value;
    const nova = box.querySelector('[data-acao="nova"]'); if (nova) nova.disabled = !ed.texto.trim();
    estadoNota(lead.id, "Digitando…"); salvarNota(lead.id);
  });
  el.addEventListener("focusout", e => { if (e.target.id === "lgTexto" && lead) salvarNota(lead.id, true); });
  el.addEventListener("click", async e => {
    const b = e.target.closest("[data-acao]"); if (!b || !lead) return;
    const a = b.dataset.acao, id = b.dataset.id, l = lead;
    if (a !== "excluir" && a !== "apagarNota") armado = null;
    if (a === "gravar") { b.disabled = true; await iniciar(l); return; }
    if (["pausar", "continuar", "parar"].includes(a)) return acao(a);
    if (a === "nova") return novaNota(l.id);
    if (a === "editar") return editarNota(l.id, id);
    if (a === "apagarNota") { if (armado !== id) { armado = id; desenharNotas(); return; } armado = null; return apagarNota(l.id, id); }
    if (a === "baixar") return baixar(l.id, id);
    if (a === "recuperar") return recuperar(l.id, id);
    if (a === "excluir") { if (armado !== id) { armado = id; desenhar(); return; } armado = null; return excluir(l.id, id); }
    if (a === "recarregar") { carregado[l.id] = false; desenhar(); await carregar(l.id); desenhar(); }
  });
  // WebM gravado pelo navegador não traz a duração: sem isto a barra do player não deixa avançar.
  el.addEventListener("loadedmetadata", e => {
    const au = e.target; if (au.tagName !== "AUDIO" || isFinite(au.duration)) return;
    const volta = () => { au.removeEventListener("timeupdate", volta); au.currentTime = 0; };
    au.addEventListener("timeupdate", volta); au.currentTime = 1e7;
  }, true);
}

crm.ligacoes = {
  async mount(el, l) {
    const trocou = lead?.id !== l.id;
    if (lead && trocou && edits[lead.id]) salvarNota(lead.id, true);
    box = el; lead = { id: l.id, name: l.name };
    if (rec && rec.leadId === l.id) rec.leadNome = l.name || l.id;
    if (!el.dataset.lg) { el.dataset.lg = "1"; ligar(el); }
    if (trocou && !rec) { msg = ""; msgErro = false; }
    desenhar();
    if (!carregado[l.id] && crm.sb) { await carregar(l.id); if (lead?.id === l.id) desenhar(); }
  },
  sair() { if (lead && edits[lead.id]) salvarNota(lead.id, true); box = null; desenharBarra(); },
  gravando: () => !!rec
};
})();
