// Funil de vendas: leads do Google Maps em quadro (arrastar entre etapas) ou tabela, com o painel de detalhe.
// Dados na tabela "leads" (data jsonb). Etapas e histórico de contato ficam no próprio lead (etapas, historico).
(()=>{
const STAGES=["Coletado","Site gerado","Abordado","Respondeu","Viu o site","Reunião marcada","Proposta enviada","Fechado","Perdido","Sem resposta"];
const slugLead=l=>{if(l.config?.slug||l.slug)return String(l.config?.slug||l.slug).trim().toLowerCase();try{return new URL(l.previewUrl).pathname.split("/").filter(Boolean)[0]||""}catch{return ""}};
const SITE={nenhum:"Sem site","so-instagram":"Só Instagram/Linktree",quebrado:"Site quebrado",proprio:"Site próprio"};
const FIELDS=[
 ["Dados",[["name","Nome do negócio","w"],["owner","Nome do dono"],["niche","Nicho"],["template","Template",["","solar","arquitetura","personal"]],["city","Cidade"],["state","UF"],["neighborhood","Bairro"],["address","Endereço","w"],["phone","Telefone"],["whatsapp","WhatsApp (só números)"],["instagram","Instagram (@perfil ou link)"],["category","Categoria no Google"],["mapsUrl","Link da ficha no Maps","w"]]],
 ["Qualificação",[["rating","Nota","n"],["reviewsCount","Nº de avaliações","n"],["lastReview","Avaliação mais recente"],["photosCount","Fotos na ficha","n"],["siteStatus","Situação do site",Object.keys(SITE)],["priority","Prioridade",["A","B","Descartar"]],["qualNotes","Por que essa prioridade","w t"]]],
 ["Abordagem",[["stage","Etapa do funil",STAGES],["resp","Responsável na equipe","resp"],["previewUrl","Link do site pronto","w"],["channel","Canal da 1ª abordagem",["","Ligação","WhatsApp","DM Instagram"]],["msgVersion","Versão da mensagem",["","A","B"]],["firstContactDate","Data da 1ª abordagem","d"],["nextStep","Próximo passo"],["nextStepDate","Data do próximo passo","d"],["objection","Objeção principal","w"],["notes","Observações","w t"]]]
];
const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl=u=>/^https:\/\//.test(String(u||""))?String(u):"";
const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);}; // dia local (às 21h de RO o UTC já virou)
const fmtR=r=>r==null||r===""?"":Number(r).toFixed(1).replace(".",",");
const fmtD=d=>d?String(d).slice(8,10)+"/"+String(d).slice(5,7):"";
const CLOSED=["Fechado","Perdido","Sem resposta"],LIMIT=24;
let db=null,leads=[],runs=[],view="board",sort={k:"createdAt",d:-1},cur=null,curTab=0,draft={},delArm=false,open={};
const eu=()=>window.crm?.me?.nome||"";
const lateL=l=>l.nextStepDate&&l.nextStepDate<=today()&&!CLOSED.includes(l.stage);

function filtered(){
  const q=$("#q").value.trim().toLowerCase(),n=$("#fNiche").value,c=$("#fCity").value,p=$("#fPri").value,r=$("#fResp").value;
  return leads.filter(l=>(!n||l.niche===n)&&(!c||l.city===c)&&(!r||(r==="-"?!l.resp:l.resp===r))&&(p==="*"||(p===""?l.priority!=="Descartar":l.priority===p))&&(!q||[l.name,l.city,l.neighborhood,l.phone,l.whatsapp,l.owner,l.id,l.instagram].join(" ").toLowerCase().includes(q)));
}
function kpis(){
  const act=leads.filter(l=>l.priority!=="Descartar"),idx=s=>STAGES.indexOf(s);
  const reached=act.filter(l=>idx(l.stage)>=2&&l.stage!=="Perdido"||l.stage==="Perdido"&&l.firstContactDate||l.stage==="Sem resposta");
  const answered=act.filter(l=>idx(l.stage)>=3&&idx(l.stage)<=7);
  const meet=act.filter(l=>idx(l.stage)>=5&&idx(l.stage)<=7);
  const won=act.filter(l=>l.stage==="Fechado");
  const pct=(a,b)=>b?Math.round(a/b*100)+"% do passo anterior":"";
  const steps=[["Leads ativos",act.length,`${act.filter(l=>l.priority==="A").length} com prioridade A`],["Sites gerados",act.filter(l=>idx(l.stage)>=1).length,""],["Abordados",reached.length,""],["Responderam",answered.length,pct(answered.length,reached.length)],["Reuniões",meet.length,pct(meet.length,answered.length)],["Fechados",won.length,pct(won.length,meet.length),"hot"]];
  $("#flow").innerHTML=`<div class="flow" role="list" aria-label="Funil em números">${steps.map(([l,v,sub,c])=>`<div role="listitem" class="${c||""}"><b>${esc(v)}</b><span>${esc(l)}</span>${sub?`<em>${esc(sub)}</em>`:""}</div>`).join("")}</div>`;
  window.crm?.count("cFunil",leads.filter(lateL).length);
}
function fillFilters(){
  const rs=$("#fResp"),rv=rs.value,eq=(window.crm?.equipe||[]).map(e=>e.nome);
  rs.innerHTML=`<option value="">Toda a equipe</option>`+[...new Set([...eq,...leads.map(l=>l.resp).filter(Boolean)])].sort().map(n=>`<option ${n===rv?"selected":""}>${esc(n)}</option>`).join("")+`<option value="-" ${rv==="-"?"selected":""}>Sem responsável</option>`;
  for(const [id,key,label] of [["#fNiche","niche","Todos os nichos"],["#fCity","city","Todas as cidades"]]){
    const el=$(id),v=el.value,opts=[...new Set(leads.map(l=>l[key]).filter(Boolean))].sort();
    el.innerHTML=`<option value="">${label}</option>`+opts.map(o=>`<option ${o===v?"selected":""}>${esc(o)}</option>`).join("");
  }
}
function card(l){
  const late=lateL(l);
  return `<button class="card" draggable="true" data-id="${esc(l.id)}"><div class="n">${esc(l.name)}</div><div class="m">${esc(l.niche)} · ${esc([l.neighborhood,l.city].filter(Boolean).join(", "))}</div><div class="r"><span class="tag ${l.priority==="A"?"A":""}">${esc(l.priority||"?")}</span><span class="tag">${esc(fmtR(l.rating))}★ (${esc(l.reviewsCount??0)})</span>${l.nextStepDate?`<span class="tag ${late?"late":""}">${esc(fmtD(l.nextStepDate))} ${esc(l.nextStep||"")}</span>`:""}${l.resp?`<span class="tag">${esc(window.crm?.primeiro(l.resp)||l.resp)}</span>`:""}${window.crm?.ig(l.instagram)?`<span class="tag">@${esc(window.crm.ig(l.instagram))}</span>`:""}${l.brief?"":`<span class="tag">sem brief</span>`}</div></button>`;
}
function render(){
  kpis();
  const list=filtered();
  $("#status").textContent=leads.length?`${list.length} de ${leads.length} leads`+(leads.some(lateL)?` · ${leads.filter(lateL).length} com próximo passo vencido`:""):"";
  if(!leads.length){
    $("#leadsView").innerHTML=`<div class="empty"><h2 style="font-size:20px">Nenhum lead ainda</h2><p>Peça para o Claude: <code>prospectar leads de energia solar em Campinas</code>. O agente pesquisa no Google Maps, qualifica e cria cada oportunidade aqui com o brief do site. Você também pode cadastrar um lead à mão em <b>Novo lead</b>.</p></div>`;
  } else if(view==="board"){
    $("#leadsView").innerHTML=`<div class="board">${STAGES.map(s=>{const its=list.filter(l=>(l.stage||"Coletado")===s).sort((a,b)=>(lateL(b)-lateL(a))||(a.priority||"Z").localeCompare(b.priority||"Z")||(b.reviewsCount||0)-(a.reviewsCount||0));const shown=open[s]?its:its.slice(0,LIMIT);return `<div class="col ${CLOSED.includes(s)?"closed":""}" data-stage="${esc(s)}"><h3>${esc(s)} <span>${its.length}</span></h3>${shown.map(card).join("")}${its.length>shown.length?`<button class="more" data-more="${esc(s)}">Mostrar mais ${its.length-shown.length}</button>`:""}</div>`}).join("")}</div>`;
  } else {
    const cols=[["name","Negócio"],["niche","Nicho"],["city","Cidade"],["rating","Nota"],["reviewsCount","Aval."],["siteStatus","Site"],["priority","Prior."],["stage","Etapa"],["resp","Resp."],["nextStepDate","Próx. passo"]];
    const s=[...list].sort((a,b)=>{const x=a[sort.k]??"",y=b[sort.k]??"";return (x>y?1:x<y?-1:0)*sort.d});
    $("#leadsView").innerHTML=`<div class="tbl"><table class="stack"><thead><tr>${cols.map(([k,t])=>`<th data-k="${k}" aria-sort="${sort.k===k?(sort.d>0?"ascending":"descending"):"none"}">${t}${sort.k===k?(sort.d>0?" ↑":" ↓"):""}</th>`).join("")}</tr></thead><tbody>${s.map(l=>`<tr data-id="${esc(l.id)}"><td><b>${esc(l.name)}</b><br><span class="note">${esc(l.id)}${window.crm?.ig(l.instagram)?" · @"+esc(window.crm.ig(l.instagram)):""}</span></td><td>${esc(l.niche)}</td><td>${esc([l.neighborhood,l.city].filter(Boolean).join(", "))}</td><td class="num">${esc(fmtR(l.rating))}</td><td class="num">${esc(l.reviewsCount??"")}</td><td>${esc(SITE[l.siteStatus]||l.siteStatus||"")}</td><td>${esc(l.priority)}</td><td>${esc(l.stage)}</td><td>${esc(window.crm?.primeiro(l.resp)||"")}</td><td>${lateL(l)?`<span class="tag late">${esc(fmtD(l.nextStepDate))}</span>`:esc(fmtD(l.nextStepDate))} ${esc(l.nextStep||"")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  $("#runs").innerHTML=runs.length?`<h2>Rodadas do agente de prospecção</h2><div class="tbl"><table class="stack"><thead><tr><th>Data</th><th>Busca</th><th class="num">Fichas vistas</th><th class="num">A</th><th class="num">B</th><th class="num">Descartados</th><th>Notas</th></tr></thead><tbody>${[...runs].sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.niche)} · ${esc(r.city)}</td><td class="num">${esc(r.seen??"")}</td><td class="num">${esc(r.a??"")}</td><td class="num">${esc(r.b??"")}</td><td class="num">${esc(r.discarded??"")}</td><td>${esc(r.notes||"")}</td></tr>`).join("")}</tbody></table></div>`:"";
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
  ch.historico=[...(l.historico||[]),logEntry("Etapa",`${l.stage||"Coletado"} → ${stage}`)];
  if(stage==="Abordado"&&!l.firstContactDate)ch.firstContactDate=today();
  return ch;
}
function paneRender(){
  const l=draft;
  $("#pTitle").textContent=l.name||"Novo lead";
  $("#pMeta").textContent=[l.id,l.niche,[l.neighborhood,l.city].filter(Boolean).join(", "),l.createdAt?"coletado "+fmtD(l.createdAt):""].filter(Boolean).join(" · ");
  const tabs=["Brief do site",...FIELDS.map(f=>f[0]),"Ligação","Atividade"];
  const owners=[...new Set([...(window.crm?.equipe||[]).map(e=>e.nome),l.nextStepResp].filter(Boolean))];
  const lostSlug=(l.stage||"")==="Perdido"?slugLead(l):"";
  $("#pTools").innerHTML=`<label>Etapa <select id="pStage">${STAGES.map(s=>`<option ${s===(l.stage||"Coletado")?"selected":""}>${esc(s)}</option>`).join("")}</select></label><label>Próximo passo <input id="pNext" value="${esc(l.nextStep||"")}" placeholder="ex.: ligar de novo" style="min-height:34px;padding:4px 8px;font-size:14px;width:170px"></label><input id="pNextD" type="date" value="${esc(l.nextStepDate||"")}" aria-label="Data do próximo passo" style="min-height:34px;padding:4px 8px;font-size:14px"><label>Responsável pelo próximo passo <select id="pNextR"><option value="">Sem responsável</option>${owners.map(n=>`<option ${n===l.nextStepResp?"selected":""}>${esc(n)}</option>`).join("")}</select></label>${cur?`<button class="sm" id="pTask">Criar tarefa</button>`:""}${lostSlug?`<button class="sm" id="pRemoveLost" data-slug="${esc(lostSlug)}">Remover página e painel</button>`:""}`;
  $("#pTabs").innerHTML=tabs.map((t,i)=>`<button role="tab" aria-selected="${i===curTab}" data-t="${i}">${t}</button>`).join("");
  const wa=String(l.whatsapp||"").replace(/\D/g,""),maps=safeUrl(l.mapsUrl),prev=safeUrl(l.previewUrl),ig=window.crm.ig(l.instagram);
  const links=`<div class="links">${maps?`<a href="${esc(maps)}" target="_blank" rel="noopener">Ficha no Maps</a>`:""}${wa?`<a href="${esc(window.crm.waLink(wa))}" target="_blank" rel="noopener">WhatsApp ${esc(l.whatsapp)}</a>`:""}${ig?`<a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener">@${esc(ig)}</a>`:""}${prev?`<a href="${esc(prev)}" target="_blank" rel="noopener">Site pronto</a>`:""}${l.phone?`<span class="tag" style="padding:7px 12px">${esc(l.phone)}</span>`:""}</div>`;
  const lig=curTab===tabs.length-2;
  $("#pBody").innerHTML=links+siteBloco(l)+(cur?`<div class="ct-sec" id="pacBox"></div>`:"")+(curTab===0?briefHtml(l):curTab===tabs.length-1?atividadeHtml(l):lig?(cur?`<div id="ligBox"></div>`:`<p class="note">Salve o lead primeiro para anotar e gravar ligações.</p>`):formHtml(FIELDS[curTab-1]));
  if(cur&&window.painelAcessoUI)window.painelAcessoUI.montar($("#pacBox"),{tipo:"lead",id:cur.id,nome:cur.name||"",email:cur.email||"",sb:window.crm.sb,aoCriar:j=>{if(j.contrato_id&&cur)cur.contratoId=cur.contratoId||j.contrato_id}});
  if(lig&&cur)window.crm?.ligacoes?.mount($("#ligBox"),cur);else window.crm?.ligacoes?.sair();
  $("#pDel").style.display=cur?"":"none";
  $("#pDeal").style.display=cur?"":"none";
  $("#pDeal").textContent=l.contratoId?"Ver contrato":"Fechar negócio";
  $("#pDel").textContent=delArm?"Confirmar exclusão":"Excluir";
}
function openLead(id,aba){
  const l=leads.find(x=>x.id===id);
  cur=l||null;draft=l?structuredClone(l):{stage:"Coletado",priority:"A",siteStatus:"nenhum",source:"manual"};
  curTab=l?(aba==="ligacao"?FIELDS.length+1:l.brief||l.config?0:1):1;delArm=false;$("#pMsg").textContent="";
  paneRender();$("#pane").classList.add("on");$("#ov").classList.add("on");$("#pane").setAttribute("aria-hidden","false");$("#pClose").focus();
}
function closePane(){window.crm?.ligacoes?.sair();$("#pane").classList.remove("on");$("#ov").classList.remove("on");$("#pane").setAttribute("aria-hidden","true");cur=null}
async function save(){
  if(!db){$("#pMsg").textContent="Sem conexão com o banco.";return}
  if(!draft.name){$("#pMsg").textContent="Preencha o nome do negócio.";curTab=1;paneRender();return}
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
      draft.id=id;draft.createdAt=today();draft.updatedAt=new Date().toISOString();draft.resp=draft.resp||eu();draft.etapas={[draft.stage||"Coletado"]:today()};draft.historico=[logEntry("Criado","Lead cadastrado à mão")];
      await db.doc("leads/"+id).set(draft);
    }
    msg.textContent="Salvo.";cur=structuredClone(draft);if(!leads.some(x=>x.id===cur.id))paneRender();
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
  return `<div class="ct-sec"><h3>Site e acesso</h3><div class="ct-act"><button data-lsite="status">Ver situação</button><button data-lsite="copiar_link">Copiar link</button><button data-lsite="revelar">Mostrar senha</button></div><div class="ct-act"><input id="lsiteNova" type="text" autocomplete="off" spellcheck="false" maxlength="${SENHA_MAX}" placeholder="Nova senha (${SENHA_MIN} a ${SENHA_MAX} caracteres)" aria-label="Nova senha do site"><button class="pri" data-lsite="definir">Definir senha</button></div><div id="lsiteBox" class="note" aria-live="polite"></div><p class="note">O site fica privado até o pagamento da implantação ser confirmado pelo Asaas. A senha aparece só aqui, para a equipe, e não é guardada. Definir uma senha nova derruba o acesso de quem já entrou: a senha anterior deixa de funcionar.</p></div>`;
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
$("#leadsView").addEventListener("click",e=>{const mo=e.target.closest("[data-more]");if(mo){open[mo.dataset.more]=true;render();return}const th=e.target.closest("th[data-k]");if(th){const k=th.dataset.k;sort={k,d:sort.k===k?-sort.d:1};render();return}const t=e.target.closest("[data-id]");if(t)openLead(t.dataset.id)});
$("#leadsView").addEventListener("dragstart",e=>{const c=e.target.closest(".card");if(c)e.dataTransfer.setData("text/plain",c.dataset.id)});
$("#leadsView").addEventListener("dragover",e=>{const c=e.target.closest(".col");if(c){e.preventDefault();c.classList.add("drop")}});
$("#leadsView").addEventListener("dragleave",e=>{const c=e.target.closest(".col");if(c&&!c.contains(e.relatedTarget))c.classList.remove("drop")});
$("#leadsView").addEventListener("drop",e=>{const c=e.target.closest(".col");if(!c)return;e.preventDefault();c.classList.remove("drop");moveStage(e.dataTransfer.getData("text/plain"),c.dataset.stage)});
$("#ov").onclick=closePane;$("#pClose").onclick=closePane;
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("#pane").classList.contains("on"))closePane()});
$("#pTools").addEventListener("change",async e=>{
  if(!cur){if(e.target.id==="pStage")draft.stage=e.target.value;if(e.target.id==="pNextD")draft.nextStepDate=e.target.value;return}
  if(e.target.id==="pStage"){await moveStage(cur.id,e.target.value);return}
  if(e.target.id==="pNext"||e.target.id==="pNextD"||e.target.id==="pNextR"){const ch={nextStep:$("#pNext").value.trim(),nextStepDate:$("#pNextD").value,nextStepResp:$("#pNextR").value||null,updatedAt:new Date().toISOString()};if(!cur){Object.assign(draft,ch);return}try{await db.doc("leads/"+cur.id).update(ch);Object.assign(cur,ch);Object.assign(draft,ch);window.crm?.toast("Próximo passo salvo.")}catch(err){$("#pMsg").textContent="Não salvou ("+(err?.code||"erro")+")."}}
});
$("#pTools").addEventListener("input",e=>{if(!cur&&e.target.id==="pNext")draft.nextStep=e.target.value});
$("#pTools").addEventListener("click",async e=>{if(e.target.id==="pTask"&&cur){const l=cur,nome=l.nextStepResp===undefined||l.nextStepResp===null?window.crm?.sugestaoProximoPasso?.(l.nextStep):l.nextStepResp,responsavel=window.crm?.equipe.find(x=>x.nome===nome)?.user_id||null;closePane();window.crm?.novaTarefa?.({lead_id:l.id,responsavel,titulo:(l.nextStep||"Falar com")+" · "+l.name,vence_em:l.nextStepDate||today()});return}if(e.target.id==="pRemoveLost"&&cur){const slug=e.target.dataset.slug,{data,error:lookupError}=await window.crm.sb.from("paginas_cache").select("slug").eq("slug",slug).maybeSingle();if(lookupError||!data){window.crm.toast(lookupError?"Não foi possível verificar o cadastro do painel.":"Não há cadastro sincronizado no painel para remover.");return}if(!window.confirm(`Remover a página e o painel de ${cur.name}? O site e o acesso dos membros serão bloqueados; nenhum dado, contrato ou arquivo será apagado. A remoção é reversível. O sistema recusa clientes com contrato.`))return;const {error}=await window.crm.sb.rpc("paginas_mudar_status",{p_slug:slug,p_status:"removido"});if(error){window.crm.toast("Não foi possível enviar a remoção: "+(error.message||error.code));return}window.crm.toast("Pedido de remoção reversível enviado.")}});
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
render();
// ---- banco ----
(async()=>{
  const timer=setTimeout(()=>{$("#status").textContent="O banco de dados ainda não respondeu. Os dados podem estar desatualizados."},10000);
  try{db=await window.crmDbReady}catch{db=null}
  if(!db){clearTimeout(timer);$("#status").textContent="Não foi possível conectar ao banco. Confira o config.js.";return}
  db.collection("leads").onSnapshot(s=>{if(!s.metadata.fromCache)clearTimeout(timer);leads=s.docs.map(d=>({...d.data(),id:d.id}));window.dispatchEvent(new CustomEvent("crm:leads",{detail:leads}));fillFilters();render();if(cur){const n=leads.find(x=>x.id===cur.id);if(n&&JSON.stringify(n)!==JSON.stringify(cur)&&JSON.stringify(draft)===JSON.stringify(cur)){cur=n;draft=structuredClone(n);paneRender()}}},e=>{clearTimeout(timer);$("#status").textContent="Erro ao carregar os leads ("+e.code+")."});
  db.collection("runs").onSnapshot(s=>{runs=s.docs.map(d=>({...d.data(),id:d.id}));render()},()=>{});
})();
})();
