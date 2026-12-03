// Acesso ao site do cliente, usado pela tela do contrato e pela ficha do lead no CRM. Só a equipe logada chega aqui.
// Quem chama manda o token de sessão do Supabase do CRM. A API confere se é da equipe (is_equipe) e pega o slug
// do registro pedido, lido com a sessão de quem chamou (RLS): contrato_id (contrato com site) ou lead_id (lead, antes
// da venda). O slug nunca vem do corpo da requisição. A senha volta só na resposta para a tela da equipe:
// não é gravada, não entra em log e não vai para mensagens.
// Erro de banco na leitura do contrato/lead vira 502 (não "sem site"), como no webhook.
// Segredo do admin do site: PREVIA_ADMIN_TOKEN, só no Vercel deste projeto.
const URL_SB = process.env.SUPABASE_URL || "https://chhbavxlemczpaqmlzin.supabase.co";
const KEY_SB = process.env.SUPABASE_ANON_KEY || "sb_publishable_JFiqgj9yKbUtoIbOL2_RoQ_y2PFuhrR";
const SITES_ADMIN = process.env.SITES_ADMIN_URL || "https://webcode-sites.vercel.app";
const PREVIA_ADMIN_TOKEN = process.env.PREVIA_ADMIN_TOKEN || "";
// Projeto do site (webcode-sites): só para ler a situação (acesso_modo, chave pública).
const SITES_SB_URL = process.env.SITES_SUPABASE_URL || "https://wfcstckpxyjldsajnixn.supabase.co";
const SITES_SB_KEY = process.env.SITES_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndmY3N0Y2tweHlqbGRzYWpuaXhuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwNTIyNjMsImV4cCI6MjExMTYyODI2M30.wXKvxTkTOBhw5JCRb3sLtvB040Ub2gAOB19EwzcvJL4";

const ACOES = new Set(["status", "definir", "revelar", "copiar_link"]);
const SLUG = /^[a-z0-9-]+$/;
const LEAD_ID = /^[A-Za-z0-9_-]{1,80}$/;
// Senha escolhida pela equipe: as mesmas regras do site (sites-webcode, src/lib/previa-acesso.ts).
const SENHA_MIN = 8;
const SENHA_MAX = 64;

// Motivo da recusa, ou null. Não inclui a senha na mensagem.
function erroSenha(senha) {
  if (typeof senha !== "string") return "a senha precisa ser texto";
  if (senha !== senha.trim()) return "a senha não pode começar nem terminar com espaço";
  const tamanho = [...senha].length;
  if (tamanho < SENHA_MIN) return "a senha precisa ter pelo menos " + SENHA_MIN + " caracteres";
  if (tamanho > SENHA_MAX) return "a senha pode ter no máximo " + SENHA_MAX + " caracteres";
  return null;
}

function responder(res, status, corpo) {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json(corpo);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return responder(res, 405, { ok: false, erro: "use POST" });

  const auth = req.headers.authorization || "";
  if (!auth.startsWith("Bearer ")) return responder(res, 401, { ok: false, erro: "sem sessão" });
  const jwt = auth.slice(7);

  let corpo = req.body;
  if (typeof corpo === "string") { try { corpo = JSON.parse(corpo); } catch { corpo = null; } }
  const acao = corpo && corpo.acao;
  const contratoId = corpo && corpo.contrato_id;
  const leadId = corpo && corpo.lead_id;
  if (!ACOES.has(acao)) return responder(res, 400, { ok: false, erro: "ação inválida" });
  const porContrato = contratoId !== undefined && contratoId !== null;
  if (porContrato ? !/^[0-9a-f-]{36}$/.test(String(contratoId)) : !LEAD_ID.test(String(leadId || "")))
    return responder(res, 400, { ok: false, erro: porContrato ? "contrato inválido" : "lead inválido" });
  // Senha informada para definir: valida antes de qualquer consulta ou chamada ao site. Vazia = o site gera (fallback).
  const senhaInformada = corpo && corpo.senha;
  const temSenha = acao === "definir" && senhaInformada !== undefined && senhaInformada !== null && senhaInformada !== "";
  if (temSenha) {
    const erro = erroSenha(senhaInformada);
    if (erro) return responder(res, 400, { ok: false, erro: erro });
  }

  try {
    // 1. Quem chama é da equipe (função is_equipe, com a sessão de quem chamou).
    const eq = await fetch(URL_SB + "/rest/v1/rpc/is_equipe", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + jwt },
      body: "{}"
    });
    if (!eq.ok || (await eq.json().catch(() => null)) !== true) return responder(res, 403, { ok: false, erro: "sem permissão" });

    // 2. O slug vem do registro pedido (lido com a sessão de quem chamou: RLS). Erro de banco = 502.
    const url = porContrato
      ? URL_SB + "/rest/v1/contratos?id=eq." + contratoId + "&select=cliente_slug"
      : URL_SB + "/rest/v1/acesso_lead_slug?lead_id=eq." + encodeURIComponent(String(leadId)) + "&select=slug";
    const reg = await fetch(url, { headers: { apikey: KEY_SB, Authorization: "Bearer " + jwt } });
    if (!reg.ok) return responder(res, 502, { ok: false, erro: "não consegui ler o " + (porContrato ? "contrato" : "lead") + " (" + reg.status + ")" });
    const linhas = await reg.json().catch(() => null);
    if (!Array.isArray(linhas)) return responder(res, 502, { ok: false, erro: "resposta inválida do banco" });
    if (!linhas[0]) return responder(res, 404, { ok: false, erro: porContrato ? "contrato não encontrado" : "este lead não tem site vinculado" });
    // Lead: o vínculo vem só da tabela acesso_lead_slug (curada, RLS da equipe). Nunca de nome, config ou previewUrl.
    const dado = porContrato ? linhas[0].cliente_slug : linhas[0].slug;
    const slug = String(dado || "").trim().toLowerCase();
    if (!slug || !SLUG.test(slug)) return responder(res, 404, { ok: false, erro: porContrato ? "este contrato não tem site vinculado" : "este lead não tem site vinculado" });

    // 3. Ações.
    if (acao === "copiar_link") return responder(res, 200, { ok: true, link: SITES_ADMIN + "/" + slug });

    if (acao === "status") {
      const r = await fetch(SITES_SB_URL + "/rest/v1/rpc/acesso_modo", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SITES_SB_KEY, Authorization: "Bearer " + SITES_SB_KEY },
        body: JSON.stringify({ p_slug: slug })
      });
      if (!r.ok) return responder(res, 502, { ok: false, erro: "não consegui ver a situação agora" });
      const j = await r.json();
      return responder(res, 200, { ok: true, slug, modo: j.modo, versao: j.versao });
    }

    // definir (com a senha escolhida pela equipe) e revelar (mostra a atual): só pelo admin do site.
    if (!PREVIA_ADMIN_TOKEN) return responder(res, 500, { ok: false, erro: "PREVIA_ADMIN_TOKEN ausente no CRM" });
    const corpoAdmin = temSenha ? { acao, slug, senha: senhaInformada } : { acao, slug };
    const r = await fetch(SITES_ADMIN + "/api/acesso-admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + PREVIA_ADMIN_TOKEN },
      body: JSON.stringify(corpoAdmin)
    });
    if (!r.ok) return responder(res, 502, { ok: false, erro: "o site não respondeu (" + r.status + ")" });
    const j = await r.json().catch(() => ({}));
    return responder(res, 200, { ok: true, slug, senha: j.senha ?? null, versao: j.versao ?? null, link: SITES_ADMIN + "/" + slug });
  } catch (e) {
    return responder(res, 500, { ok: false, erro: "falha interna" });
  }
};
