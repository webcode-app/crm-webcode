// Webhook do Asaas: https://crm-webcode.vercel.app/api/asaas
// O Asaas manda o token no cabeçalho "asaas-access-token". Quem confere o token e grava é o banco
// (função asaas_webhook em supabase/asaas.sql), então aqui não há segredo nenhum: só repassamos.
const URL_SB = process.env.SUPABASE_URL || "https://chhbavxlemczpaqmlzin.supabase.co";
const KEY_SB = process.env.SUPABASE_ANON_KEY || "sb_publishable_JFiqgj9yKbUtoIbOL2_RoQ_y2PFuhrR";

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
    res.status(200).json(out || { ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, erro: String(e && e.message || e) });
  }
};
