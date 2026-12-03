// Webhook do Asaas: https://crm-webcode.vercel.app/api/asaas
// O Asaas manda o token no cabeçalho "asaas-access-token". Quem confere o token e grava é o banco
// (função asaas_webhook em supabase/asaas.sql), então aqui não há segredo nenhum: só repassamos.
const URL_SB = process.env.SUPABASE_URL || "https://chhbavxlemczpaqmlzin.supabase.co";
const KEY_SB = process.env.SUPABASE_ANON_KEY || "sb_publishable_JFiqgj9yKbUtoIbOL2_RoQ_y2PFuhrR";
// Liberação do site (sites-webcode). A senha de admin fica só no Vercel deste projeto (env), nunca no código.
const SITES_ADMIN = process.env.SITES_ADMIN_URL || "https://webcode-sites.vercel.app";
const PREVIA_ADMIN_TOKEN = process.env.PREVIA_ADMIN_TOKEN || "";

module.exports = async (req, res) => {
  if (req.method !== "POST") { res.status(200).json({ ok: true, info: "webhook do Asaas (use POST)" }); return; }
  const token = req.headers["asaas-access-token"] || "";
  let evento = req.body;
  if (typeof evento === "string") { try { evento = JSON.parse(evento); } catch { evento = null; } }
  if (!evento || typeof evento !== "object") { res.status(400).json({ ok: false, erro: "corpo inválido" }); return; }
  try {
    const r = await fetch(URL_SB + "/rest/v1/rpc/asaas_webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + KEY_SB },
      body: JSON.stringify({ p_token: String(token), p_evento: evento })
    });
    const out = await r.json().catch(() => null);
    if (!r.ok) { res.status(500).json({ ok: false, erro: "banco respondeu " + r.status }); return; }
    if (out && out.ok === false) { res.status(401).json(out); return; }

    // Pagamento da implantação confirmado pelo Asaas: libera o site (idempotente no lado do site).
    // Se a liberação falhar, responde 502: o Asaas reenvia o evento e tenta de novo.
    const rl = await fetch(URL_SB + "/rest/v1/rpc/asaas_site_a_liberar", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + KEY_SB },
      body: JSON.stringify({ p_token: String(token), p_evento_id: String(evento.id || "") })
    });
    // Erro do banco na consulta de liberação não pode virar "não elegível": responde 502 e o Asaas reenvia.
    if (!rl.ok) { res.status(502).json({ ok: false, erro: "consulta de liberação falhou (" + rl.status + ")" }); return; }
    const lib = await rl.json().catch(() => null);
    if (lib && lib.slug) {
      if (!PREVIA_ADMIN_TOKEN) { res.status(500).json({ ok: false, erro: "PREVIA_ADMIN_TOKEN ausente no CRM" }); return; }
      const rs = await fetch(SITES_ADMIN + "/api/acesso-admin", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + PREVIA_ADMIN_TOKEN },
        body: JSON.stringify({ acao: "liberar", slug: lib.slug, pagamento_ref: lib.pagamento_ref })
      });
      if (!rs.ok) { res.status(502).json({ ok: false, erro: "liberação do site falhou (" + rs.status + ")" }); return; }
      if (out) out.liberado = lib.slug;
    }
    res.status(200).json(out || { ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, erro: String(e && e.message || e) });
  }
};
