// Acesso ao site do cliente, usado pela tela do contrato no CRM. Só a equipe logada chega aqui.
// Quem chama manda o token de sessão do Supabase do CRM. A API confere se é da equipe (is_equipe) e se
// o site pedido é o do contrato (RLS do contrato). A senha volta só na resposta para a tela da equipe:
// não é gravada, não entra em log e não vai para mensagens.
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
  if (!ACOES.has(acao)) return responder(res, 400, { ok: false, erro: "ação inválida" });
  if (!/^[0-9a-f-]{36}$/.test(String(contratoId || ""))) return responder(res, 400, { ok: false, erro: "contrato inválido" });

  try {
    // 1. Quem chama é da equipe (função is_equipe, com a sessão de quem chamou).
    const eq = await fetch(URL_SB + "/rest/v1/rpc/is_equipe", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + jwt },
      body: "{}"
    });
    if (!eq.ok || (await eq.json().catch(() => null)) !== true) return responder(res, 403, { ok: false, erro: "sem permissão" });

    // 2. O site é o do contrato pedido (RLS do contrato: quem não enxerga o contrato não recebe o slug).
    const ct = await fetch(URL_SB + "/rest/v1/contratos?id=eq." + contratoId + "&select=cliente_slug", {
      headers: { apikey: KEY_SB, Authorization: "Bearer " + jwt }
    });
    const linhas = ct.ok ? await ct.json().catch(() => []) : [];
    const slug = linhas[0] && linhas[0].cliente_slug;
    if (!slug || !SLUG.test(slug)) return responder(res, 404, { ok: false, erro: "este contrato não tem site vinculado" });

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

    // definir (gera senha nova) e revelar (mostra a atual): só pelo admin do site.
    if (!PREVIA_ADMIN_TOKEN) return responder(res, 500, { ok: false, erro: "PREVIA_ADMIN_TOKEN ausente no CRM" });
    const r = await fetch(SITES_ADMIN + "/api/acesso-admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + PREVIA_ADMIN_TOKEN },
      body: JSON.stringify({ acao, slug })
    });
    if (!r.ok) return responder(res, 502, { ok: false, erro: "o site não respondeu (" + r.status + ")" });
    const j = await r.json().catch(() => ({}));
    return responder(res, 200, { ok: true, slug, senha: j.senha ?? null, versao: j.versao ?? null, link: SITES_ADMIN + "/" + slug });
  } catch (e) {
    return responder(res, 500, { ok: false, erro: "falha interna" });
  }
};
