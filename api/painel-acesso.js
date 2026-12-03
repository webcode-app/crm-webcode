// Cria o acesso do cliente ao painel (reunião): usuário no site com senha provisória + contrato rascunho no CRM.
// Só a equipe logada chega aqui (token de sessão do CRM, conferido com is_equipe). O slug vem do registro pedido
// (acesso_lead_slug do lead, ou cliente_slug do contrato), nunca do corpo. A senha provisória é digitada por quem
// está na reunião: não é gravada aqui, não entra em log e NÃO volta na resposta. Nenhum e-mail é enviado ao cliente.
// Rascunho de contrato não sincroniza com o painel nem gera cobrança: a cobrança só nasce quando o cliente
// envia o cadastro (painel_cadastro_receber). Segredo do admin do site: PREVIA_ADMIN_TOKEN (só no Vercel).
const URL_SB = process.env.SUPABASE_URL || "https://chhbavxlemczpaqmlzin.supabase.co";
const KEY_SB = process.env.SUPABASE_ANON_KEY || "sb_publishable_JFiqgj9yKbUtoIbOL2_RoQ_y2PFuhrR";
const SITES_ADMIN = process.env.SITES_ADMIN_URL || "https://webcode-sites.vercel.app";
const PREVIA_ADMIN_TOKEN = process.env.PREVIA_ADMIN_TOKEN || "";

const SLUG = /^[a-z0-9-]+$/;
const LEAD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const UUID = /^[0-9a-f-]{36}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Mesmas regras de senha do site (sites-webcode, src/lib/previa-acesso.ts) e de api/previa-acesso.js.
const SENHA_MIN = 8;
const SENHA_MAX = 64;

function erroSenha(senha) {
  if (typeof senha !== "string") return "a senha precisa ser texto";
  if (senha !== senha.trim()) return "a senha não pode começar nem terminar com espaço";
  const n = [...senha].length;
  if (n < SENHA_MIN) return "a senha precisa ter pelo menos " + SENHA_MIN + " caracteres";
  if (n > SENHA_MAX) return "a senha pode ter no máximo " + SENHA_MAX + " caracteres";
  return null;
}

// Número finito entre 0 e o teto; texto "1.500,00" ou "1500.5" aceito. null = inválido.
function dinheiro(v, teto) {
  if (v === undefined || v === null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= teto ? Math.round(n * 100) / 100 : null;
}
function inteiro(v, padrao, min, max) {
  if (v === undefined || v === null || v === "") return padrao;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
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
  if (!corpo || typeof corpo !== "object") return responder(res, 400, { ok: false, erro: "pedido inválido" });

  // Valida tudo antes de qualquer chamada externa.
  const contratoId = corpo.contrato_id;
  const leadId = corpo.lead_id;
  const porContrato = contratoId !== undefined && contratoId !== null;
  if (porContrato ? !UUID.test(String(contratoId)) : !LEAD_ID.test(String(leadId || "")))
    return responder(res, 400, { ok: false, erro: porContrato ? "contrato inválido" : "lead inválido" });
  if (corpo.confirmar !== true) return responder(res, 400, { ok: false, erro: "confirme a criação do acesso" });
  const email = String(corpo.email || "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) return responder(res, 400, { ok: false, erro: "e-mail inválido" });
  const erro = erroSenha(corpo.senha);
  if (erro) return responder(res, 400, { ok: false, erro });
  const setup = dinheiro(corpo.setup, 100000);
  const mensalidade = dinheiro(corpo.mensalidade, 100000);
  const meses = inteiro(corpo.meses, 6, 1, 60);
  const dia = inteiro(corpo.dia_vencimento, 10, 1, 31);
  if (setup === null || mensalidade === null) return responder(res, 400, { ok: false, erro: "valores inválidos" });
  if (meses === null || dia === null) return responder(res, 400, { ok: false, erro: "prazo inválido" });
  const plano = String(corpo.plano || "").trim().slice(0, 80);
  if (!PREVIA_ADMIN_TOKEN) return responder(res, 500, { ok: false, erro: "PREVIA_ADMIN_TOKEN ausente no CRM" });

  try {
    // 1. Quem chama é da equipe.
    const eq = await fetch(URL_SB + "/rest/v1/rpc/is_equipe", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + jwt },
      body: "{}"
    });
    if (!eq.ok || (await eq.json().catch(() => null)) !== true) return responder(res, 403, { ok: false, erro: "sem permissão" });

    // 2. Slug do registro (lido com a sessão de quem chamou: RLS). Erro de banco = 502, não "sem site".
    const url = porContrato
      ? URL_SB + "/rest/v1/contratos?id=eq." + contratoId + "&select=cliente_slug,cliente,cpf_cnpj"
      : URL_SB + "/rest/v1/acesso_lead_slug?lead_id=eq." + encodeURIComponent(String(leadId)) + "&select=slug";
    const reg = await fetch(url, { headers: { apikey: KEY_SB, Authorization: "Bearer " + jwt } });
    if (!reg.ok) return responder(res, 502, { ok: false, erro: "não consegui ler o " + (porContrato ? "contrato" : "lead") + " (" + reg.status + ")" });
    const linhas = await reg.json().catch(() => null);
    if (!Array.isArray(linhas)) return responder(res, 502, { ok: false, erro: "resposta inválida do banco" });
    if (!linhas[0]) return responder(res, 404, { ok: false, erro: porContrato ? "contrato não encontrado" : "este lead não tem site vinculado" });
    const slug = String((porContrato ? linhas[0].cliente_slug : linhas[0].slug) || "").trim().toLowerCase();
    if (!slug || !SLUG.test(slug)) return responder(res, 404, { ok: false, erro: porContrato ? "este contrato não tem site vinculado" : "este lead não tem site vinculado" });
    // Contrato que já tem CPF/CNPJ não precisa de novo cadastro: o painel abre direto depois da troca de senha.
    const pendente = porContrato ? !String(linhas[0].cpf_cnpj || "").replace(/\D/g, "") : true;
    const nome = String(corpo.nome || (porContrato ? linhas[0].cliente : "") || "").trim().slice(0, 120);

    // 3. Usuário e vínculo no site (senha provisória + troca obrigatória). Antes do rascunho: se o site recusar
    // (por exemplo, sem cliente cadastrado no painel), nenhum contrato fica para trás.
    const r = await fetch(SITES_ADMIN + "/api/acesso-admin", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + PREVIA_ADMIN_TOKEN },
      body: JSON.stringify({ acao: "criar_painel", slug, email, senha: corpo.senha, nome, cadastro_pendente: pendente })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) {
      const msg = j && typeof j.error === "string" ? j.error : "o site não respondeu (" + r.status + ")";
      return responder(res, r.status >= 400 && r.status < 500 ? r.status : 502, { ok: false, erro: msg });
    }

    // 4. Lead: contrato rascunho com plano e valores (a função confere equipe, vínculo e limites).
    let contrato = porContrato ? String(contratoId) : null;
    if (!porContrato) {
      const rp = await fetch(URL_SB + "/rest/v1/rpc/painel_contrato_rascunho", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: KEY_SB, Authorization: "Bearer " + jwt },
        body: JSON.stringify({ p: { lead_id: String(leadId), email, plano, setup, mensalidade, meses, dia_vencimento: dia } })
      });
      const idc = await rp.json().catch(() => null);
      if (!rp.ok || typeof idc !== "string") {
        const motivo = idc && typeof idc.message === "string" ? idc.message : "erro " + rp.status;
        return responder(res, 502, { ok: false, erro: "O acesso foi criado, mas o contrato não: " + motivo + ". Corrija e crie de novo (a senha provisória é atualizada)." });
      }
      contrato = idc;
    }

    return responder(res, 200, {
      ok: true, slug, contrato_id: contrato, usuario: j.usuario || "criado", cadastro_pendente: pendente,
      link: SITES_ADMIN + "/painel"
    });
  } catch (e) {
    return responder(res, 500, { ok: false, erro: "falha interna" });
  }
};
