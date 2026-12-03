// Funil de vendas: leads do Google Maps em quadro (arrastar entre etapas) ou tabela, com o painel de detalhe.
// Dados na tabela "leads" (data jsonb). Etapas e histórico de contato ficam no próprio lead (etapas, historico).
(()=>{
const STAGES=window.crm.ETAPAS,MARCOS=window.crm.MARCOS;
const slugLead=l=>{if(l.config?.slug||l.slug)return String(l.config?.slug||l.slug).trim().toLowerCase();try{return new URL(l.previewUrl).pathname.split("/").filter(Boolean)[0]||""}catch{return ""}};
const SITE={nenhum:"Sem site","so-instagram":"Só Instagram/Linktree",quebrado:"Site quebrado",proprio:"Site próprio"};
const FIELDS=[
 ["Dados",[["name","Nome do negócio","w"],["owner","Nome do dono"],["niche","Nicho"],["template","Template",["","solar","arquitetura","personal"]],["city","Cidade"],["state","UF"],["neighborhood","Bairro"],["address","Endereço","w"],["phone","Telefone"],["whatsapp","WhatsApp (só números)"],["instagram","Instagram (@perfil ou link)"],["category","Categoria no Google"],["mapsUrl","Link da ficha no Maps","w"]]],
 ["Qualificação",[["rating","Nota","n"],["reviewsCount","Nº de avaliações","n"],["lastReview","Avaliação mais recente"],["photosCount","Fotos na ficha","n"],["siteStatus","Situação do site",Object.keys(SITE)],["priority","Prioridade",["A","B","Descartar"]],["qualNotes","Por que essa prioridade","w t"]]],
 ["Abordagem",[["previewUrl","Link do site pronto","w"],["channel","Canal da 1ª abordagem",["","Ligação","WhatsApp","DM Instagram"]],["msgVersion","Versão da mensagem",["","A","B"]],["firstContactDate","Data da 1ª abordagem","d"],["objection","Objeção principal","w"],["notes","Observações","w t"]]]
];
const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl=u=>/^https:\/\//.test(String(u||""))?String(u):"";
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);}; // dia local (às 21h de RO o UTC já virou)
const fmtR=r=>r==null||r===""?"":Number(r).toFixed(1).replace(".",",");
const fmtD=d=>d?String(d).slice(8,10)+"/"+String(d).slice(5,7):"";
const CLOSED=["Fechado","Perdido"],LIMIT=24;
let db=null,leads=[],runs=[],view="board",sort={k:"createdAt",d:-1},cur=null,curTab=0,draft={},delArm=false,open={},foco="",abertas={};
const eu=()=>window.crm?.me?.nome||"";
// Próximo passo do lead = a próxima tarefa aberta ligada a ele (Tarefas). Antes do tarefas-v2.sql, o campo antigo do lead.
const passo=l=>{const t=window.crm?.tarefasV2?window.crm.proximaTarefa?.(l.id):null;if(t)return{txt:t.titulo,d:t.vence_em||"",quem:window.crm.primeiro(window.crm.nomeDe(t.responsavel)),st:window.crm.tarefaStatus(t)};if(window.crm?.tarefasV2)return null;return l.nextStep?{txt:l.nextStep,d:l.nextStepDate||"",quem:l.nextStepResp||""}:null};
const lateL=l=>{const p=passo(l);return !!(p&&p.d&&p.d<=today()&&!CLOSED.includes(l.stage))};

// ---- foco do vendedor: quem ligar hoje e quem está parado ----
const PARADO=7;
const diasDesde=iso=>iso?Math.floor((new Date(today()+"T12:00Z")-new Date(String(iso).slice(0,10)+"T12:00Z"))/864e5):null;
function ultimoMov(l){const ds=[l.createdAt,...Object.values(l.etapas||{}),...(l.historico||[]).map(h=>h.em)].filter(Boolean).map(d=>String(d).slice(0,10)).sort();return ds[ds.length-1]||""}
const ativo=l=>!CLOSED.includes(l.stage)&&l.priority!=="Descartar";
const paradoL=l=>{if(!ativo(l)||(l.stage||"Novo")==="Novo")return 0;const d=diasDesde(ultimoMov(l));return d!=null&&d>=PARADO?d:0};
const FOCOS={hoje:["Para hoje",l=>{const p=passo(l);return ativo(l)&&p&&p.d===today()}],atrasados:["Atrasados",l=>ativo(l)&&lateL(l)&&passo(l).d<today()],parados:[`Parados há ${PARADO}+ dias`,l=>paradoL(l)>0],semtarefa:["Sem próxima tarefa",l=>ativo(l)&&!passo(l)],a:["Só prioridade A",l=>l.priority==="A"]};
function focoBar(base){
  $("#foco").innerHTML=`<button type="button" class="fchip" data-foco="" aria-pressed="${!foco}">Todos <span>${base.length}</span></button>`+Object.entries(FOCOS).map(([k,[t,fn]])=>{const n=base.filter(fn).length;return `<button type="button" class="fchip ${k==="atrasados"&&n?"hot":""}" data-foco="${k}" aria-pressed="${foco===k}">${esc(t)} <span>${n}</span></button>`}).join("");
}
function filtered(){
  const q=$("#q").value.trim().toLowerCase(),n=$("#fNiche").value,c=$("#fCity").value,p=$("#fPri").value,r=$("#fResp").value;
  const fx=foco&&FOCOS[foco]?FOCOS[foco][1]:()=>true;
  return leads.filter(l=>fx(l)&&(!n||l.niche===n)&&(!c||l.city===c)&&(!r||(r==="-"?!l.resp:l.resp===r))&&(p==="*"||(p===""?l.priority!=="Descartar":l.priority===p))&&(!q||[l.name,l.city,l.neighborhood,l.phone,l.whatsapp,l.owner,l.id,l.instagram].join(" ").toLowerCase().includes(q)));
}
function kpis(){
  const act=leads.filter(l=>l.priority!=="Descartar"),idx=s=>STAGES.indexOf(s);
  const tem=(l,t)=>(l.tags||[]).includes(t);
  const reached=act.filter(l=>idx(l.stage)>=1&&l.stage!=="Perdido"||l.stage==="Perdido"&&(l.firstContactDate||tem(l,"Sem resposta")));
  const answered=act.filter(l=>tem(l,"Respondeu")||idx(l.stage)>=2&&idx(l.stage)<=4);
  const meet=act.filter(l=>idx(l.stage)>=2&&idx(l.stage)<=4);
  const won=act.filter(l=>l.stage==="Fechado");
  const pct=(a,b)=>b?Math.round(a/b*100)+"% do passo anterior":"";
  const steps=[["Leads ativos",act.length,`${act.filter(l=>l.priority==="A").length} com prioridade A`],["Site pronto",act.filter(l=>tem(l,"Site pronto")).length,""],["Em contato",reached.length,""],["Responderam",answered.length,pct(answered.length,reached.length)],["Reuniões",meet.length,pct(meet.length,answered.length)],["Fechados",won.length,pct(won.length,meet.length),"hot"]];
  $("#flow").innerHTML=`<div class="flow" role="list" aria-label="Funil em números">${steps.map(([l,v,sub,c])=>`<div role="listitem" class="${c||""}"><b>${esc(v)}</b><span>${esc(l)}</span>${sub?`<em>${esc(sub)}</em>`:""}</div>`).join("")}</div>`;
  window.crm?.count("cFunil",0);
}
function fillFilters(){
  const rs=$("#fResp"),rv=rs.value,eq=(window.crm?.equipe||[]).map(e=>e.nome);
  rs.innerHTML=`<option value="">Toda a equipe</option>`+[...new Set([...eq,...leads.map(l=>l.resp).filter(Boolean)])].sort().map(n=>`<option ${n===rv?"selected":""}>${esc(n)}</option>`).join("")+`<option value="-" ${rv==="-"?"selected":""}>Sem responsável</option>`;
  for(const [id,key,label] of [["#fNiche","niche","Todos os nichos"],["#fCity","city","Todas as cidades"]]){
    const el=$(id),v=el.value,opts=[...new Set(leads.map(l=>l[key]).filter(Boolean))].sort();
    el.innerHTML=`<option value="">${label}</option>`+opts.map(o=>`<option ${o===v?"selected":""}>${esc(o)}</option>`).join("");
  }
}
const ICO={wa:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11 11 0 0 0 3.3 17.1L2 22l5-1.3A11 11 0 0 0 20.5 3.5ZM12 20.1a9 9 0 0 1-4.6-1.3l-.3-.2-3 .8.8-2.9-.2-.3A9.1 9.1 0 1 1 12 20.1Zm5-6.8c-.3-.1-1.6-.8-1.9-.9s-.4-.1-.6.1-.7.9-.9 1.1-.3.2-.6.1a7.4 7.4 0 0 1-3.7-3.2c-.3-.5.3-.5.8-1.6a.5.5 0 0 0 0-.5L9.3 6.7c-.2-.6-.5-.5-.6-.5h-.6a1 1 0 0 0-.8.4 3.3 3.3 0 0 0-1 2.4 5.8 5.8 0 0 0 1.2 3.1 13.2 13.2 0 0 0 5.1 4.5c1.9.8 2.6.9 3.6.7a3 3 0 0 0 2-1.4 2.4 2.4 0 0 0 .2-1.4c-.1-.1-.3-.2-.6-.3Z" fill="currentColor"/></svg>`,tel:`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`};
const nichoCurto=n=>String(n||"").replace(/ e móveis planejados$/i,"").replace(/ e interiores$/i,"").replace(/^Energia solar$/i,"Solar");
// Cartão do funil: só o que o vendedor precisa para agir. O resto (nota, avaliações, Instagram, bairro) fica na ficha.
function card(l){
  const late=lateL(l),p=passo(l),par=paradoL(l),wa=String(l.whatsapp||"").replace(/\D/g,""),tel=String(l.phone||"").replace(/[^\d+]/g,"");
  const resp=l.resp?window.crm?.primeiro(l.resp)||l.resp:"";
  const hoje=p&&p.d===today();
  const quando=!p?"":!p.d?"Sem prazo":late&&!hoje?"Venceu "+fmtD(p.d):hoje?"Hoje":fmtD(p.d);
  return `<div class="card ${late&&!hoje?"is-late":hoje?"is-hoje":""}" role="button" tabindex="0" draggable="true" data-id="${esc(l.id)}" aria-label="${esc(l.name)}">
    <div class="c-h"><span class="n">${esc(l.name)}</span>${l.priority==="A"?`<span class="pri" title="Prioridade A">A</span>`:""}</div>
    <div class="m">${esc([nichoCurto(l.niche),l.city].filter(Boolean).join(" · "))}</div>
    ${(l.tags||[]).length?`<div class="tg">${l.tags.map(t=>`<span class="tag ${t==="Viu o site"||t==="Respondeu"?"ok":t==="Sem resposta"?"off":""}">${esc(t)}</span>`).join("")}</div>`:""}
    ${p?`<div class="nx"><span class="d">${esc(quando)}</span><span class="tx">${esc(p.quem&&p.txt.toLowerCase().startsWith(p.quem.toLowerCase()+":")?p.txt.slice(p.quem.length+1).trim().replace(/^./,c=>c.toUpperCase()):p.txt)}${p.quem&&p.quem!==resp?` <i>· ${esc(p.quem)}</i>`:""}</span></div>`:ativo(l)?`<div class="nx none"><span class="d">Sem próxima tarefa</span></div>`:""}
    ${par?`<div class="parado">Parado há ${par} dias</div>`:""}
    <div class="c-f">${resp?`<span class="who" title="Quem cuida: ${esc(l.resp)}"><span class="av c${Math.max(0,(window.crm?.equipe||[]).findIndex(e=>e.nome===l.resp))%5}">${esc(resp[0].toUpperCase())}</span>${esc(resp)}</span>`:"<span></span>"}<span class="qa">${wa?`<a href="${esc(window.crm.waLink(wa))}" target="_blank" rel="noopener" class="ic wa" title="WhatsApp ${esc(l.whatsapp)}" aria-label="WhatsApp de ${esc(l.name)}">${ICO.wa}</a>`:""}${tel?`<a href="tel:${esc(tel)}" class="ic" title="Ligar ${esc(l.phone)}" aria-label="Ligar para ${esc(l.name)}">${ICO.tel}</a>`:""}</span></div>
  </div>`;
}
function render(){
  kpis();
  const nf0=$("#fPri").value;focoBar(leads.filter(l=>nf0==="*"||(nf0===""?l.priority!=="Descartar":l.priority===nf0)));
  const list=filtered();
  $("#status").textContent=leads.length?`${list.length} de ${leads.length} leads`+(leads.some(lateL)?` · ${leads.filter(lateL).length} com tarefa vencida`:""):"";
  const nf=["#fNiche","#fCity","#fResp"].filter(id=>$(id).value).length+($("#fPri").value?1:0);$("#fBtn").textContent=nf?`Filtros (${nf})`:"Filtros";
  if(!leads.length){
    $("#leadsView").innerHTML=`<div class="empty"><h2 style="font-size:20px">Nenhum lead ainda</h2><p>Peça para o Claude: <code>prospectar leads de energia solar em Campinas</code>. O agente pesquisa no Google Maps, qualifica e cria cada oportunidade aqui com o brief do site. Você também pode cadastrar um lead à mão em <b>Novo lead</b>.</p></div>`;
  } else if(view==="board"){
    const filtrando=!!(foco||$("#q").value.trim());
    $("#leadsView").innerHTML=`<div class="board">${STAGES.filter(s=>!filtrando||list.some(l=>(l.stage||"Novo")===s)).map(s=>{const its=list.filter(l=>(l.stage||"Novo")===s).sort((a,b)=>(lateL(b)-lateL(a))||(a.priority||"Z").localeCompare(b.priority||"Z")||String(passo(a)?.d||"9").localeCompare(String(passo(b)?.d||"9"))||(b.reviewsCount||0)-(a.reviewsCount||0));const shown=open[s]?its:its.slice(0,LIMIT);if(CLOSED.includes(s)&&!abertas[s]&&!filtrando)return `<div class="col mini" data-stage="${esc(s)}"><button class="mini-h" data-abrecol="${esc(s)}" title="Mostrar ${esc(s)}"><span>${esc(s)}</span><b>${its.length}</b></button></div>`;return `<div class="col ${CLOSED.includes(s)?"closed":""}" data-stage="${esc(s)}"><h3>${esc(s)} <span>${its.length}${CLOSED.includes(s)?` <button class="ghost sm" data-fechacol="${esc(s)}" aria-label="Recolher ${esc(s)}">Recolher</button>`:""}</span></h3>${shown.map(card).join("")}${its.length>shown.length?`<button class="more" data-more="${esc(s)}">Mostrar mais ${its.length-shown.length}</button>`:""}</div>`}).join("")}</div>`;
  } else {
    const cols=[["name","Negócio"],["niche","Nicho"],["city","Cidade"],["rating","Nota"],["reviewsCount","Aval."],["siteStatus","Site"],["priority","Prior."],["stage","Etapa"],["resp","Resp."],["nextStepDate","Próxima tarefa"]];
    const s=[...list].sort((a,b)=>{const x=a[sort.k]??"",y=b[sort.k]??"";return (x>y?1:x<y?-1:0)*sort.d});
    $("#leadsView").innerHTML=`<div class="tbl"><table class="stack"><thead><tr>${cols.map(([k,t])=>`<th data-k="${k}" aria-sort="${sort.k===k?(sort.d>0?"ascending":"descending"):"none"}">${t}${sort.k===k?(sort.d>0?" ↑":" ↓"):""}</th>`).join("")}</tr></thead><tbody>${s.map(l=>`<tr data-id="${esc(l.id)}"><td><b>${esc(l.name)}</b><br><span class="note">${esc(l.id)}${window.crm?.ig(l.instagram)?" · @"+esc(window.crm.ig(l.instagram)):""}</span></td><td>${esc(l.niche)}</td><td>${esc([l.neighborhood,l.city].filter(Boolean).join(", "))}</td><td class="num">${esc(fmtR(l.rating))}</td><td class="num">${esc(l.reviewsCount??"")}</td><td>${esc(SITE[l.siteStatus]||l.siteStatus||"")}</td><td>${esc(l.priority)}</td><td>${esc(l.stage)}</td><td>${esc(window.crm?.primeiro(l.resp)||"")}</td><td>${(()=>{const p=passo(l);return p?`${lateL(l)?`<span class="tag late">${esc(fmtD(p.d))}</span>`:esc(fmtD(p.d))} ${esc(p.txt)}`:""})()}</td></tr>`).join("")}</tbody></table></div>`;
  }
  $("#runs").innerHTML=runs.length?`<details><summary>Rodadas do agente de prospecção (${runs.length})</summary><div class="tbl"><table class="stack"><thead><tr><th>Data</th><th>Busca</th><th class="num">Fichas vistas</th><th class="num">A</th><th class="num">B</th><th class="num">Descartados</th><th>Notas</th></tr></thead><tbody>${[...runs].sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.niche)} · ${esc(r.city)}</td><td class="num">${esc(r.seen??"")}</td><td class="num">${esc(r.a??"")}</td><td class="num">${esc(r.b??"")}</td><td class="num">${esc(r.discarded??"")}</td><td>${esc(r.notes||"")}</td></tr>`).join("")}</tbody></table></div></details>`:"";
}
// ---- config -> arquivo .ts ----
const ident=k=>/^[A-Za-z_$][\w$]*$/.test(k)?k:JSON.stringify(k);
function ts(v,ind=""){
  const n=ind+"  ";
  if(Array.isArray(v)){if(!v.length)return "[]";const flat=v.every(x=>typeof x!=="object");return flat&&JSON.stringify(v).length<90?"["+v.map(x=>JSON.stringify(x)).join(", ")+"]":"[\n"+v.map(x=>n+ts(x,n)).join(",\n")+",\n"+ind+"]"}
  if(v&&typeof v==="object"){const e=Object.entries(v).filter(([,x])=>x!==undefined&&x!==null);if(!e.length)return "{}";const one="{ "+e.map(([k,x])=>ident(k)+": "+ts(x,n)).join(", ")+" }";return one.length<90&&!one.includes("\n")?one:"{\n"+e.map(([k,x])=>n+ident(k)+": "+ts(x,n)).join(",\n")+",\n"+ind+"}"}
  return JSON.stringify(v);
}
const configTs=c=>`import type { ClientConfig } from "@/lib/types";\n\nconst client: ClientConfig = ${ts(c)};\n\nexport default client;\n`;
function briefHtml(l){
  const b=l.brief||{},c=l.config;
  if(!b.angle&&!c)return `<p>Este lead ainda não tem brief. Peça ao Claude: <b>gerar o brief do site para ${esc(l.name)}</b>.</p>`;
  const li=a=>(a||[]).map(x=>`<li>${esc(x)}</li>`).join("");
  const col=c?.colors||{};
  let h=`<div class="brief">`;
  if(b.angle)h+=`<h3>Ângulo do site e da abordagem</h3><p>${esc(b.angle)}</p>`;
  h+=`<h3>Template e cores</h3><p>Template <b>${esc(c?.template||l.template||"?")}</b>. ${col.primary?`<span class="sw" style="background:${/^#[0-9a-f]{3,8}$/i.test(col.primary)?col.primary:"transparent"}"></span>${esc(col.primary)}`:""} ${col.secondary?`<span class="sw" style="background:${/^#[0-9a-f]{3,8}$/i.test(col.secondary)?col.secondary:"transparent"}"></span>${esc(col.secondary)}`:""}</p>${b.colorNote?`<p class="note">${esc(b.colorNote)}</p>`:""}`;
  if(b.photos?.length)h+=`<h3>Fotos para separar</h3><ul>${li(b.photos)}</ul>`;
  if(b.reviewsToFeature?.length)h+=`<h3>Avaliações em destaque</h3>${b.reviewsToFeature.map(r=>`<blockquote>${esc(r)}</blockquote>`).join("")}`;
  if(b.todo?.length)h+=`<h3>Checklist antes de publicar</h3><ol>${li(b.todo)}</ol>`;
  if(b.pitch)h+=`<h3>Mensagem de abordagem sugerida</h3><blockquote>${esc(b.pitch)}</blockquote><button data-copy="pitch">Copiar mensagem</button>`;
  if(c){const slug=c.slug||"slug",tpl=c.template||"solar";
    h+=`<h3>Aplicar no projeto sites-templates</h3><p class="note">1. Rode o comando abaixo na pasta do projeto. 2. Substitua o conteúdo de <b>src/clients/${esc(slug)}.ts</b> pelo arquivo abaixo. 3. Troque as fotos marcadas como provisórias.</p><div class="cmd"><code>npm run novo-cliente -- ${esc(tpl)} ${esc(slug)}</code><button data-copy="cmd">Copiar</button></div><div class="cmd"><code>src/clients/${esc(slug)}.ts</code><button data-copy="ts">Copiar arquivo</button></div><pre>${esc(configTs(c))}</pre>`;}
  return h+`</div>`;
}
function formHtml(sec){
  return `<div class="grid">${sec[1].map(([k,label,o])=>{
    const v=draft[k]??"",w=typeof o==="string"&&o.includes("w")?"w":"";
    let input;
    if(o==="resp"){const ns=[...new Set([...(window.crm?.equipe||[]).map(e=>e.nome),v].filter(Boolean))];input=`<select data-k="${k}"><option value="">Ninguém ainda</option>${ns.map(x=>`<option ${x===v?"selected":""}>${esc(x)}</option>`).join("")}</select>`}
    else if(Array.isArray(o))input=`<select data-k="${k}">${o.map(x=>`<option value="${esc(x)}" ${x===v?"selected":""}>${esc(SITE[x]||x||"–")}</option>`).join("")}</select>`;
    else if(o&&o.includes("t"))input=`<textarea data-k="${k}">${esc(v)}</textarea>`;
    else input=`<input data-k="${k}" ${o==="n"?'type="number" step="any"':o==="d"?'type="date"':""} value="${esc(v)}">`;
    return `<label class="${w}">${esc(label)}${input}</label>`}).join("")}</div>`;
}
const CANAIS=["Ligação","WhatsApp","Instagram","E-mail","Reunião","Nota"];
function atividadeHtml(l){
  if(!cur)return `<p class="note">Salve o lead primeiro para registrar contatos.</p>`;
  const h=[...(l.historico||[])].reverse();
  return `<form class="logform" id="logF"><select id="logC" aria-label="Canal">${CANAIS.map(c=>`<option>${c}</option>`).join("")}</select><input id="logT" placeholder="O que aconteceu? (ex.: atendeu, pediu para ligar sexta)" aria-label="Registro do contato" required><button class="pri">Registrar</button></form>
  <ul class="hist">${h.map(x=>`<li><span>${esc(new Date(x.em).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}))} · ${esc(x.tipo)}${x.por?" · "+esc(x.por):""}</span>${esc(x.texto)}</li>`).join("")||`<li class="note">Nenhum contato registrado. Cada ligação ou mensagem registrada aqui fica no histórico do lead, e as mudanças de etapa entram sozinhas.</li>`}</ul>`;
}
const logEntry=(tipo,texto)=>({em:new Date().toISOString(),por:eu(),tipo,texto});
function stageChange(l,stage,ch){
  ch.etapas={...(l.etapas||{}),[stage]:today()};
  ch.historico=[...(l.historico||[]),logEntry("Etapa",`${l.stage||"Novo"} → ${stage}`)];
  if(stage==="Em contato"&&!l.firstContactDate)ch.firstContactDate=today();
  return ch;
}
// Ficha do lead: Resumo (o dia a dia), Ligação, Brief, Dados (tudo que se edita) e Site e acesso.
const TABS=["Resumo","Ligação","Brief","Dados","Site e acesso"],T_RES=0,T_LIG=1,T_BRIEF=2,T_DADOS=3,T_SITE=4;
function tarefasHtml(l){
  const c=window.crm;if(!c?.tarefasV2&&!(c?.tarefas?.()||[]).length&&l.nextStep)return `<p class="note">Próximo passo: <b>${esc(l.nextStep)}</b>${l.nextStepDate?" · "+esc(fmtD(l.nextStepDate)):""}. Rode <b>supabase/tarefas-v2.sql</b> para ele virar tarefa.</p>`;
  const ts=c?.tarefasDoLead?.(l.id)||[],ab=ts.filter(t=>!t.feito_em),fe=ts.filter(t=>t.feito_em).slice(-3).reverse(),t0=today();
  const li=t=>`<li class="${t.feito_em?"done":""}"><input type="checkbox" data-tkdone="${esc(t.id)}" ${t.feito_em?"checked":""} aria-label="${t.feito_em?"Reabrir":"Concluir"}: ${esc(t.titulo)}"><span class="tt">${esc(t.titulo)}<small>${t.responsavel?esc(c.primeiro(c.nomeDe(t.responsavel))):"sem responsável"}${c.tarefaStatus(t)==="fazendo"?" · fazendo":""}</small></span><span class="wh ${!t.feito_em&&t.vence_em&&t.vence_em<t0?"late":""}">${t.vence_em?esc((!t.feito_em&&t.vence_em<t0?"venceu ":"")+window.crm.quando(t.vence_em)):""}</span></li>`;
  const eq=(c?.equipe||[]).map(e=>`<option value="${esc(e.user_id)}" ${e.user_id===c.me?.id?"selected":""}>${esc(e.nome)}</option>`).join("");
  return `<ul class="ld-tk">${ab.map(li).join("")||`<li class="note">Nenhuma tarefa aberta. Todo lead ativo deve ter uma próxima tarefa com data.</li>`}${fe.map(li).join("")}</ul>
  <form class="ld-tkadd" id="ldTk"><input name="titulo" placeholder="Próxima tarefa (ex.: ligar sexta às 10h)" aria-label="Nova tarefa deste lead" required><select name="resp" aria-label="Quem faz"><option value="">Sem responsável</option>${eq}</select><input type="date" name="prazo" value="${esc(addD(today(),1))}" aria-label="Prazo"><button class="pri">Adicionar</button></form>`;
}
const addD=(iso,n)=>window.crm?.addDays?window.crm.addDays(iso,n):iso;
function resumoHtml(l){
  const eqs=[...new Set([...(window.crm?.equipe||[]).map(e=>e.nome),l.resp].filter(Boolean))];
  return `<div class="ld-top"><label>Etapa<select id="pStage">${STAGES.map(s=>`<option ${s===(l.stage||"Novo")?"selected":""}>${esc(s)}</option>`).join("")}</select></label><label>Quem cuida do lead<select id="pResp"><option value="">Ninguém ainda</option>${eqs.map(n=>`<option ${n===l.resp?"selected":""}>${esc(n)}</option>`).join("")}</select></label><label>Prioridade<select id="pPri">${["A","B","Descartar"].map(x=>`<option ${x===l.priority?"selected":""}>${x}</option>`).join("")}</select></label></div>
  <section class="ld-sec ld-tags"><h3>Marcos</h3><div>${[...new Set([...MARCOS,...(l.tags||[])])].map(t=>`<button type="button" class="fchip" data-tag="${esc(t)}" aria-pressed="${(l.tags||[]).includes(t)}">${esc(t)}</button>`).join("")}</div></section>
  <section class="ld-sec"><h3>Tarefas</h3>${tarefasHtml(l)}</section>
  <section class="ld-sec"><h3>Contatos e histórico</h3>${atividadeHtml(l)}</section>`;
}
function paneRender(){
  const l=draft;
  $("#pTitle").textContent=l.name||"Novo lead";
  $("#pMeta").textContent=[l.niche,[l.neighborhood,l.city].filter(Boolean).join(", "),l.createdAt?"coletado "+fmtD(l.createdAt):"",l.id].filter(Boolean).join(" · ");
  $("#pTools").innerHTML="";$("#pTools").hidden=true;
  $("#pTabs").innerHTML=(cur?TABS:["Dados"]).map((t,i)=>{const k=cur?i:T_DADOS;return `<button role="tab" aria-selected="${k===curTab}" data-t="${k}">${t}</button>`}).join("");
  const wa=String(l.whatsapp||"").replace(/\D/g,""),maps=safeUrl(l.mapsUrl),prev=safeUrl(l.previewUrl),ig=window.crm.ig(l.instagram);
  const links=`<div class="links">${wa?`<a class="wa" href="${esc(window.crm.waLink(wa))}" target="_blank" rel="noopener">WhatsApp</a>`:""}${l.phone?`<a href="tel:${esc(String(l.phone).replace(/[^\d+]/g,""))}">Ligar ${esc(l.phone)}</a>`:""}${prev?`<a href="${esc(prev)}" target="_blank" rel="noopener">Ver site</a>`:""}${ig?`<a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener">@${esc(ig)}</a>`:""}${maps?`<a href="${esc(maps)}" target="_blank" rel="noopener">Google Maps</a>`:""}</div>`;
  const lostSlug=(l.stage||"")==="Perdido"?slugLead(l):"";
  let body="";
  if(curTab===T_RES)body=links+resumoHtml(l);
  else if(curTab===T_LIG)body=cur?`<div id="ligBox"></div>`:`<p class="note">Salve o lead primeiro para anotar e gravar ligações.</p>`;
  else if(curTab===T_BRIEF)body=briefHtml(l);
  else if(curTab===T_SITE)body=siteBloco(l)+(cur?`<div class="ct-sec" id="pacBox"></div>`:"")+(lostSlug?`<div class="ct-sec"><h3>Lead perdido</h3><p class="note">Bloqueia o site e o painel deste lead. Não apaga nada e pode ser desfeito em Clientes > Páginas.</p><button id="pRemoveLost" data-slug="${esc(lostSlug)}">Remover página e painel</button></div>`:"");
  else body=FIELDS.map(f=>`<h3 class="ld-h">${esc(f[0])}</h3>${formHtml(f)}`).join("");
  $("#pBody").innerHTML=body;
  if(curTab===T_SITE&&cur&&window.painelAcessoUI)window.painelAcessoUI.montar($("#pacBox"),{tipo:"lead",id:cur.id,nome:cur.name||"",email:cur.email||"",sb:window.crm.sb,aoCriar:j=>{if(j.contrato_id&&cur)cur.contratoId=cur.contratoId||j.contrato_id}});
  if(curTab===T_LIG&&cur)window.crm?.ligacoes?.mount($("#ligBox"),cur);else window.crm?.ligacoes?.sair();
  $("#pDel").style.display=cur?"":"none";
  $("#pDeal").style.display=cur?"":"none";
  $("#pSave").style.display=curTab===T_DADOS?"":"none";
  $("#pDeal").textContent=l.contratoId?"Ver contrato":"Fechar negócio";
  $("#pDeal").className=l.contratoId?"":"pri-out";
  $("#pDel").textContent=delArm?"Confirmar exclusão":"Excluir lead";
}
function openLead(id,aba){
  const l=leads.find(x=>x.id===id);
  cur=l||null;draft=l?structuredClone(l):{stage:"Novo",tags:[],priority:"A",siteStatus:"nenhum",source:"manual"};
  curTab=l?(aba==="ligacao"?T_LIG:T_RES):T_DADOS;delArm=false;$("#pMsg").textContent="";
  paneRender();$("#pane").classList.add("on");$("#ov").classList.add("on");$("#pane").setAttribute("aria-hidden","false");$("#pClose").focus();
}
function closePane(){window.crm?.ligacoes?.sair();$("#pane").classList.remove("on");$("#ov").classList.remove("on");$("#pane").setAttribute("aria-hidden","true");cur=null}
async function save(){
  if(!db){$("#pMsg").textContent="Sem conexão com o banco.";return}
  if(!draft.name){$("#pMsg").textContent="Preencha o nome do negócio.";curTab=T_DADOS;paneRender();return}
  const msg=$("#pMsg");msg.textContent="Salvando…";
  try{
    if(cur){
      const ch={};for(const k of Object.keys(draft))if(JSON.stringify(draft[k])!==JSON.stringify(cur[k]))ch[k]=draft[k];
      if(!Object.keys(ch).length){msg.textContent="Nada mudou.";return}
      if(ch.stage){stageChange(cur,ch.stage,ch);Object.assign(draft,ch)}
      ch.updatedAt=new Date().toISOString();
      await db.doc("leads/"+cur.id).update(ch);
    } else {
      const id="MAN-"+Date.now().toString(36).toUpperCase();
      draft.id=id;draft.createdAt=today();draft.updatedAt=new Date().toISOString();draft.resp=draft.resp||eu();draft.etapas={[draft.stage||"Novo"]:today()};draft.historico=[logEntry("Criado","Lead cadastrado à mão")];
      await db.doc("leads/"+id).set(draft);
    }
    msg.textContent="Salvo.";const novo=!leads.some(x=>x.id===draft.id);cur=structuredClone(draft);if(novo){curTab=T_RES;paneRender()}
  }catch(e){msg.textContent=e?.code==="invalid_argument"?"Você não tem permissão para editar.":"Não salvou ("+(e?.code||"erro")+"). Tente de novo."}
}
async function moveStage(id,stage){
  const l=leads.find(x=>x.id===id);if(!l||l.stage===stage||!db)return;
  const ch=stageChange(l,stage,{stage,updatedAt:new Date().toISOString()});
  try{await db.doc("leads/"+id).update(ch);if(cur&&cur.id===id){Object.assign(cur,ch);Object.assign(draft,ch);paneRender()}window.crm?.toast(`${l.name}: ${stage}`)}catch(e){$("#status").textContent="Não foi possível mover ("+(e?.code||"erro")+")."}
}
// ---- site e acesso na ficha do lead (api/previa-acesso.js com lead_id; o servidor confere o slug no lead) ----
// Senha só como texto (textContent): nunca vai a innerHTML nem a log. Definir senha valida as regras e pede confirmação.
let siteBusy=false;
function siteBloco(l){
  if(!cur)return "";
  return `<div class="ct-sec"><div class="ct-act"><button data-lsite="status">Ver situação</button><button data-lsite="copiar_link">Copiar link</button><button data-lsite="revelar">Mostrar senha</button></div><div class="ct-act"><input id="lsiteNova" type="text" autocomplete="off" spellcheck="false" maxlength="${SENHA_MAX}" placeholder="Nova senha (${SENHA_MIN} a ${SENHA_MAX} caracteres)" aria-label="Nova senha do site"><button class="pri" data-lsite="definir">Definir senha</button></div><div id="lsiteBox" class="note" aria-live="polite"></div><p class="note">O site fica privado até o pagamento da implantação ser confirmado pelo Asaas. A senha aparece só aqui, para a equipe, e não é guardada. Definir uma senha nova derruba o acesso de quem já entrou: a senha anterior deixa de funcionar.</p></div>`;
}
// Mesmas regras do servidor (api/previa-acesso.js e sites-webcode): 8 a 64 caracteres, sem espaço nas pontas.
const SENHA_MIN=8,SENHA_MAX=64;
function erroSenhaTela(s){
  if(s!==s.trim())return "A senha não pode começar nem terminar com espaço.";
  const n=[...s].length;
  if(n<SENHA_MIN)return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
  if(n>SENHA_MAX)return `A senha pode ter no máximo ${SENHA_MAX} caracteres.`;
  return null;
}
async function siteLead(acao){
  if(!cur||siteBusy)return;
  const box=$("#lsiteBox"),out=t=>{if(box)box.textContent=t};
  let senha=null;
  if(acao==="definir"){
    senha=($("#lsiteNova")?.value)??"";
    const erro=erroSenhaTela(senha);
    if(erro)return out(erro);
    if(!window.confirm(`Definir a nova senha do site de ${cur.name}? A senha anterior deixa de funcionar e quem já entrou precisa usar a nova.`))return;
  }
  siteBusy=true;out("Consultando…");
  try{
    const {data}=await window.crm.sb.auth.getSession();
    const jwt=data?.session?.access_token;
    if(!jwt)throw new Error("sessão expirou; entre de novo");
    const corpo={acao,lead_id:cur.id};if(senha!==null)corpo.senha=senha;
    const r=await fetch("/api/previa-acesso",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+jwt},body:JSON.stringify(corpo)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok||!j.ok)throw new Error(j.erro||"não deu");
    if(acao==="definir"){const campo=$("#lsiteNova");if(campo)campo.value=""}
    if(acao==="copiar_link"){await navigator.clipboard?.writeText(j.link);out("Link copiado: "+j.link)}
    else if(acao==="status")out(`/${j.slug}: ${j.modo==="publico"?"público":"privado"}${j.versao?" · senha versão "+j.versao:""}`);
    else out(j.senha?`Senha de /${j.slug}: ${j.senha}${j.versao?" (versão "+j.versao+")":""}`:"Sem senha definida para este site.");
  }catch(e){out("Não deu: "+(e.message||"erro"))}
  finally{siteBusy=false}
}
$("#pBody").addEventListener("click",e=>{const s=e.target.closest("[data-lsite]");if(s)siteLead(s.dataset.lsite)});
// ---- eventos ----
for(const id of ["#q","#fNiche","#fCity","#fPri","#fResp"])$(id).addEventListener("input",render);
$("#vBoard").onclick=()=>{view="board";$("#vBoard").setAttribute("aria-pressed","true");$("#vTable").setAttribute("aria-pressed","false");render()};
$("#vTable").onclick=()=>{view="table";$("#vTable").setAttribute("aria-pressed","true");$("#vBoard").setAttribute("aria-pressed","false");render()};
$("#add").onclick=()=>openLead(null);
$("#leadsView").addEventListener("click",e=>{if(e.target.closest(".qa a"))return;const ac=e.target.closest("[data-abrecol]");if(ac){abertas[ac.dataset.abrecol]=true;render();return}const fc=e.target.closest("[data-fechacol]");if(fc){abertas[fc.dataset.fechacol]=false;render();return}const mo=e.target.closest("[data-more]");if(mo){open[mo.dataset.more]=true;render();return}const th=e.target.closest("th[data-k]");if(th){const k=th.dataset.k;sort={k,d:sort.k===k?-sort.d:1};render();return}const t=e.target.closest("[data-id]");if(t)openLead(t.dataset.id)});
$("#leadsView").addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches(".card")){e.preventDefault();openLead(e.target.dataset.id)}});
$("#foco").addEventListener("click",e=>{const b=e.target.closest("[data-foco]");if(!b)return;foco=b.dataset.foco;render()});
$("#leadsView").addEventListener("dragstart",e=>{const c=e.target.closest(".card");if(c)e.dataTransfer.setData("text/plain",c.dataset.id)});
$("#leadsView").addEventListener("dragover",e=>{const c=e.target.closest(".col");if(c){e.preventDefault();c.classList.add("drop")}});
$("#leadsView").addEventListener("dragleave",e=>{const c=e.target.closest(".col");if(c&&!c.contains(e.relatedTarget))c.classList.remove("drop")});
$("#leadsView").addEventListener("drop",e=>{const c=e.target.closest(".col");if(!c)return;e.preventDefault();c.classList.remove("drop");moveStage(e.dataTransfer.getData("text/plain"),c.dataset.stage)});
$("#ov").onclick=closePane;$("#pClose").onclick=closePane;
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("#pane").classList.contains("on"))closePane()});
async function mudarLead(ch,ok){if(!cur||!db)return;try{await db.doc("leads/"+cur.id).update({...ch,updatedAt:new Date().toISOString()});Object.assign(cur,ch);Object.assign(draft,ch);window.crm?.toast(ok)}catch(err){$("#pMsg").textContent="Não salvou ("+(err?.code||"erro")+")."}}
$("#pBody").addEventListener("change",async e=>{
  const id=e.target.id;
  if(!cur){if(id==="pStage")draft.stage=e.target.value;return}
  if(id==="pStage"){await moveStage(cur.id,e.target.value);return}
  if(id==="pResp"){await mudarLead({resp:e.target.value||null},"Responsável pelo lead salvo.");return}
  if(id==="pPri"){await mudarLead({priority:e.target.value},"Prioridade salva.");return}
  if(e.target.dataset.tkdone){e.target.disabled=true;await window.crm?.statusTarefa?.(e.target.dataset.tkdone,e.target.checked?"feito":"a_fazer");paneRender()}
});
$("#pBody").addEventListener("click",async e=>{const tg=e.target.closest("[data-tag]");if(tg&&cur){const t=tg.dataset.tag,has=(cur.tags||[]).includes(t),tags=has?cur.tags.filter(x=>x!==t):[...(cur.tags||[]),t];await mudarLead({tags,historico:[...(cur.historico||[]),logEntry("Marco",(has?"Tirou ":"Marcou ")+t)]},has?`Marco "${t}" removido.`:`Marco "${t}" marcado.`);paneRender();return}if(e.target.id==="pRemoveLost"&&cur){const slug=e.target.dataset.slug,{data,error:lookupError}=await window.crm.sb.from("paginas_cache").select("slug").eq("slug",slug).maybeSingle();if(lookupError||!data){window.crm.toast(lookupError?"Não foi possível verificar o cadastro do painel.":"Não há cadastro sincronizado no painel para remover.");return}if(!window.confirm(`Remover a página e o painel de ${cur.name}? O site e o acesso dos membros serão bloqueados; nenhum dado, contrato ou arquivo será apagado. A remoção é reversível. O sistema recusa clientes com contrato.`))return;const {error}=await window.crm.sb.rpc("paginas_mudar_status",{p_slug:slug,p_status:"removido"});if(error){window.crm.toast("Não foi possível enviar a remoção: "+(error.message||error.code));return}window.crm.toast("Pedido de remoção reversível enviado.")}});
$("#pBody").addEventListener("submit",async e=>{
  if(e.target.id!=="ldTk")return;e.preventDefault();if(!cur)return;
  const f=new FormData(e.target),titulo=String(f.get("titulo")||"").trim();if(!titulo)return;
  e.target.querySelector("button").disabled=true;
  const ok=await window.crm?.criarTarefa?.({titulo,responsavel:f.get("resp")||null,vence_em:f.get("prazo")||null,lead_id:cur.id,contrato_id:cur.contratoId||null});
  if(ok){paneRender();$("#ldTk [name=titulo]")?.focus()}else e.target.querySelector("button").disabled=false;
});
$("#pBody").addEventListener("submit",async e=>{
  if(e.target.id!=="logF")return;e.preventDefault();
  const t=$("#logT").value.trim();if(!t||!cur)return;
  const ch={historico:[...(cur.historico||[]),logEntry($("#logC").value,t)],updatedAt:new Date().toISOString()};
  if(!cur.firstContactDate&&$("#logC").value!=="Nota")ch.firstContactDate=today();
  try{await db.doc("leads/"+cur.id).update(ch);Object.assign(cur,ch);Object.assign(draft,ch);paneRender();$("#logT")?.focus()}catch(err){$("#pMsg").textContent="Não registrou ("+(err?.code||"erro")+")."}
});
$("#pTabs").addEventListener("click",e=>{const b=e.target.closest("[data-t]");if(b){curTab=+b.dataset.t;paneRender()}});
$("#pBody").addEventListener("input",e=>{const k=e.target.dataset.k;if(!k)return;let v=e.target.value;if(e.target.type==="number")v=v===""?null:+v;draft[k]=v});
$("#pBody").addEventListener("click",async e=>{const b=e.target.closest("[data-copy]");if(!b)return;const c=draft.config||{};const txt={pitch:draft.brief?.pitch||"",cmd:`npm run novo-cliente -- ${c.template||"solar"} ${c.slug||"slug"}`,ts:configTs(c)}[b.dataset.copy];try{await navigator.clipboard.writeText(txt);b.textContent="Copiado"}catch{b.textContent="Selecione e copie à mão"}setTimeout(()=>{b.textContent=b.dataset.copy==="ts"?"Copiar arquivo":b.dataset.copy==="pitch"?"Copiar mensagem":"Copiar"},1800)});
$("#pSave").onclick=save;
$("#pDeal").onclick=()=>{if(!cur)return;const l=structuredClone(cur);closePane();window.dispatchEvent(new CustomEvent("crm:fechar",{detail:l}))};
$("#pDel").onclick=async()=>{if(!cur||!db)return;if(!delArm){delArm=true;paneRender();return}try{await db.doc("leads/"+cur.id).delete();closePane()}catch(e){$("#pMsg").textContent="Não excluiu ("+(e?.code||"erro")+")."}};
window.crm&&(window.crm.openLead=(id,aba)=>{if(crm.view!=="funil")location.hash="funil";openLead(id,aba)});
window.crm&&(window.crm.atualizarLead=async(id,ch)=>{if(!db)throw new Error("sem conexão");await db.doc("leads/"+id).update({...ch,updatedAt:new Date().toISOString()});});
// Gravação terminada (ligacoes.js): entra no histórico do lead sem redesenhar o painel
window.crm&&(window.crm.ligacaoNoHistorico=async(id,texto)=>{
  const l=leads.find(x=>x.id===id);if(!l||!db)return;
  const ch={historico:[...(l.historico||[]),logEntry("Ligação",texto)],updatedAt:new Date().toISOString()};
  if(!l.firstContactDate)ch.firstContactDate=today();
  try{await db.doc("leads/"+id).update(ch);Object.assign(l,ch);if(cur&&cur.id===id){const igual=JSON.stringify(draft)===JSON.stringify(cur);Object.assign(cur,ch);if(igual)Object.assign(draft,ch);else{draft.historico=ch.historico;if(ch.firstContactDate)draft.firstContactDate=ch.firstContactDate}}}catch{}
});
window.addEventListener("crm:equipe",()=>{fillFilters();render()});
window.addEventListener("crm:tarefas",()=>{render();if(cur&&curTab===T_RES&&$("#pane").classList.contains("on")&&!$("#pBody").contains(document.activeElement))paneRender()});
$("#fBtn").onclick=()=>{const r=$("#fRow"),on=r.hidden;r.hidden=!on;$("#fBtn").setAttribute("aria-expanded",String(on))};
render();
// ---- banco ----
(async()=>{
  const timer=setTimeout(()=>{$("#status").textContent="O banco de dados ainda não respondeu. Os dados podem estar desatualizados."},10000);
  try{db=await window.crmDbReady}catch{db=null}
  if(!db){clearTimeout(timer);$("#status").textContent="Não foi possível conectar ao banco. Confira o config.js.";return}
  db.collection("leads").onSnapshot(s=>{if(!s.metadata.fromCache)clearTimeout(timer);leads=s.docs.map(d=>window.crm.normLead({...d.data(),id:d.id}));window.dispatchEvent(new CustomEvent("crm:leads",{detail:leads}));fillFilters();render();if(cur){const n=leads.find(x=>x.id===cur.id);if(n&&JSON.stringify(n)!==JSON.stringify(cur)&&JSON.stringify(draft)===JSON.stringify(cur)){cur=n;draft=structuredClone(n);paneRender()}}},e=>{clearTimeout(timer);$("#status").textContent="Erro ao carregar os leads ("+e.code+")."});
  db.collection("runs").onSnapshot(s=>{runs=s.docs.map(d=>({...d.data(),id:d.id}));render()},()=>{});
})();
})();
