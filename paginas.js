// Espelho de páginas do projeto webcode-sites.
(() => {
const $ = s => document.querySelector(s), root = $("#paginas");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
let cache = [], loaded = false, loading = false, erro = "", incluirRemovidas = false, seq = 0;
const OPEN = new Set(["Novo","Em contato","Reunião","Proposta","Coletado","Site gerado","Abordado","Respondeu","Viu o site","Reunião marcada","Proposta enviada"]);
const dataBr = v => v ? new Date(v).toLocaleDateString("pt-BR") : "—";
function slugDoLead(l) {
  if (l.config?.slug || l.slug) return String(l.config?.slug || l.slug).trim().toLowerCase();
  try { return new URL(l.previewUrl).pathname.split("/").filter(Boolean)[0] || ""; } catch { return ""; }
}
function statusLabel(s) { return ({ previa:"Prévia", ativo:"Ativo", suspenso:"Suspenso", removido:"Removido (reversível)" })[s] || "Sem cadastro no painel"; }
const css = document.createElement("style");
css.textContent = "#paginas{padding-bottom:48px}.pg-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}.pg-table{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);overflow:auto}.pg-table table{width:100%;border-collapse:collapse;min-width:760px}.pg-table th,.pg-table td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:middle}.pg-table th{font-size:13px;color:var(--mute);font-weight:600}.pg-table tr:last-child td{border-bottom:0}.pg-actions{display:flex;gap:6px;align-items:center}.pg-actions button,.pg-actions a{min-height:32px;padding:3px 9px;font-size:13px}.pg-note{font-size:13px;color:var(--mute);line-height:1.5;margin:10px 0}.pg-status{font-size:13px;color:var(--mute)}";
document.head.appendChild(css);
function link(l,p) {
  const raw=l.previewUrl||(p.dominio?"https://"+p.dominio:"https://webcode-sites.vercel.app/"+p.slug);
  try { const u=new URL(raw); return u.protocol==="https:"?u.href:""; } catch { return ""; }
}
function render() {
  if(root.hidden)return;
  if(!crm.sb){root.innerHTML='<div class="warnbox">Sem conexão com o banco.</div>';return}
  if(!loaded){root.innerHTML='<div class="skel"></div><div class="skel" style="width:70%"></div>';return}
  const activeLeads=crm.leads.filter(l=>OPEN.has(l.stage||"Novo")&&l.priority!=="Descartar"&&slugDoLead(l));
  const pages=activeLeads.map(l=>{const slug=slugDoLead(l),p=cache.find(x=>x.slug===slug);return {l,p:p||{slug,nome:l.name,criado_em:null,acessos:null,status:null,missing:true}};})
    .filter(x=>x.p.missing||incluirRemovidas||x.p.status!=="removido");
  const stamp=cache.reduce((a,p)=>p.atualizado_em>a?p.atualizado_em:a,"");
  let rows=pages.map(({p,l})=>{
    const url=link(l,p);
    const action=p.missing?'<span class="note">Cadastro pendente no painel</span>':p.status==="removido"
      ? '<button data-restore="'+esc(p.slug)+'" data-name="'+esc(p.nome)+'">Restaurar</button>'
      : '<button data-remove="'+esc(p.slug)+'" data-name="'+esc(p.nome)+'">Remover página e painel</button>';
    return '<tr><td><b>'+esc(l.name)+'</b><div class="note">/'+esc(p.slug)+' · '+esc(l.id||"")+'</div></td>'+
      '<td>'+esc(dataBr(p.criado_em))+'</td><td>'+(p.missing?"—":Number(p.acessos||0).toLocaleString("pt-BR"))+'</td>'+
      '<td>'+esc(statusLabel(p.status))+'</td><td><div class="pg-actions">'+(url?'<a class="btn" href="'+esc(url)+'" target="_blank" rel="noopener">Abrir</a>':"")+action+'</div></td></tr>';
  }).join("");
  root.innerHTML='<div class="pg-bar"><button class="pri" id="pgRefresh" '+(loading?"disabled":"")+'>'+(loading?"Atualizando…":"Atualizar páginas")+'</button>'+
    '<label class="note"><input id="pgRemoved" type="checkbox" '+(incluirRemovidas?"checked":"")+' style="min-height:0;accent-color:var(--acc)"> Mostrar removidas</label>'+
    '<span class="pg-status">'+pages.length+' página(s) · '+(stamp?"sincronizado "+new Date(stamp).toLocaleString("pt-BR"):"aguardando sincronização")+'</span></div>'+
    (erro?'<div class="warnbox">'+esc(erro)+'</div>':"")+
    '<p class="pg-note">Acessos contam eventos do tipo <b>visita</b> (não visitantes únicos). Data e status vêm do cadastro do cliente no webcode-sites. Quando o lead tem slug mas o painel não tem cadastro, a linha aparece com metadados indisponíveis e sem ação de remoção. Remover suspende o site e bloqueia a edição no painel; os dados e arquivos ficam guardados e podem ser restaurados.</p>'+
    (pages.length?'<div class="pg-table"><table><thead><tr><th>Lead / página</th><th>Criada em</th><th>Acessos</th><th>Status do projeto</th><th>Ação</th></tr></thead><tbody>'+rows+'</tbody></table></div>':
      '<div class="empty"><h2>Nenhuma página para leads em andamento</h2><p>Atualize para buscar o espelho do painel. Leads fechados, perdidos e descartados não aparecem.</p></div>');
}
async function loadCache() {
  if(!crm.sb)return;
  const {data,error}=await crm.sb.from("paginas_cache").select("*").order("criado_em",{ascending:false}).limit(1000);
  loaded=true; erro=error?"Não foi possível carregar as páginas ("+(error.code||error.message)+"). Rode supabase/paginas.sql no CRM.":"";
  if(!error)cache=data||[];
  render();
}
async function refresh() {
  if(!crm.sb||loading)return;
  loading=true;erro="";render();
  const {error}=await crm.sb.rpc("paginas_sincronizar");
  if(error){loading=false;erro="Não iniciou a sincronização ("+(error.code||error.message)+").";render();return}
  const current=++seq, start=Date.now();
  const poll=async()=>{
    await loadCache();
    if(current!==seq)return;
    if(Date.now()-start<10000&&root.isConnected&&!root.hidden)setTimeout(poll,1200);
    else{loading=false;render()}
  };
  setTimeout(poll,700);
}
root.addEventListener("change",e=>{if(e.target.id==="pgRemoved"){incluirRemovidas=e.target.checked;render()}});
root.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.id==="pgRefresh"){await refresh();return}
  const slug=b.dataset.remove||b.dataset.restore;if(!slug)return;
  const restore=!!b.dataset.restore,nome=b.dataset.name||slug;
  const msg=restore
    ? "Restaurar "+nome+"? O site volta a abrir e o painel volta a funcionar com o status anterior. Os dados guardados serão mantidos."
    : "Remover a página e o painel de "+nome+"? O site deixará de abrir e os membros perdem acesso de edição. Nenhum registro, contrato, revisão, contato, acesso ou arquivo será apagado. É reversível pelo botão Restaurar. O sistema recusa clientes com contrato.";
  if(!window.confirm(msg))return;
  b.disabled=true;
  const {error}=await crm.sb.rpc("paginas_mudar_status",{p_slug:slug,p_status:restore?"restaurar":"removido"});
  if(error){crm.toast("Não foi possível enviar a ação: "+(error.message||error.code));b.disabled=false;return}
  crm.toast(restore?"Pedido de restauração enviado.":"Pedido de remoção reversível enviado.");
  await refresh();
});
window.addEventListener("crm:view",e=>{if(e.detail==="paginas"){render();if(!loaded)loadCache()}});
window.addEventListener("crm:leads",()=>{if(crm.view==="paginas")render()});
window.addEventListener("crm:equipe",()=>{if(crm.view==="paginas")render()});
(async()=>{
  try{await window.crmDbReady}catch{}
  if(!window.crmSb){loaded=true;erro="Sem conexão com o banco do CRM.";render();return}
  crm.sb=crm.sb||window.crmSb;await loadCache();
  crm.sb.channel("rt-paginas").on("postgres_changes",{event:"*",schema:"public",table:"paginas_cache"},()=>{if(crm.view==="paginas")loadCache()}).subscribe();
})();
})();
