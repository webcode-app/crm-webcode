// Bloco "Acesso do cliente ao painel" usado na ficha do lead (funil.js) e no contrato (contratos.js).
// A equipe digita e-mail e senha provisória na reunião; a API (api/painel-acesso.js) cria o acesso no site.
// Tudo é montado com textContent/value (nada de innerHTML com dado digitado). A senha fica só na memória desta
// tela, some depois de criar e nunca é mostrada de volta. O cliente não recebe e-mail nenhum.
(function () {
  const SENHA_MIN = 8, SENHA_MAX = 64;
  const PAINEL = "https://webcode-sites.vercel.app/painel";
  const estados = new Map(); // chave tipo:id -> valores digitados (sobrevivem ao redesenho da ficha)
  let planosCache = null, busy = false;

  const brl = n => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  function erroSenha(s) {
    if (s !== s.trim()) return "A senha não pode começar nem terminar com espaço.";
    const n = [...s].length;
    if (n < SENHA_MIN) return `A senha precisa ter pelo menos ${SENHA_MIN} caracteres.`;
    if (n > SENHA_MAX) return `A senha pode ter no máximo ${SENHA_MAX} caracteres.`;
    return null;
  }
  const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const numero = v => { const n = Number(String(v ?? "").replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };

  function el(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (k === "text") e.textContent = v; else if (k in e) e[k] = v; else e.setAttribute(k, v); }
    e.append(...filhos.filter(Boolean));
    return e;
  }
  function campo(rotulo, input) {
    const l = el("label", { className: "note" }, rotulo + " ", input);
    l.style.display = "inline-flex"; l.style.flexDirection = "column"; l.style.gap = "3px"; l.style.marginRight = "10px";
    return l;
  }

  async function carregaPlanos(sb) {
    if (planosCache) return planosCache;
    const { data } = await sb.from("planos").select("*").eq("ativo", true).order("ordem");
    planosCache = data || [];
    return planosCache;
  }

  // cfg: { tipo: "lead"|"contrato", id, nome, email, sb, valores?: {plano,setup,mensalidade,meses}, pendente? }
  async function montar(box, cfg) {
    if (!box) return;
    const chave = cfg.tipo + ":" + cfg.id;
    const lead = cfg.tipo === "lead";
    let planos = [];
    if (lead) { try { planos = await carregaPlanos(cfg.sb); } catch { planos = []; } }
    if (!box.isConnected) return; // a ficha mudou enquanto os planos carregavam
    const p0 = planos[0] || { nome: "", setup: 0, mensalidade: 0, meses: 6 };
    const v = cfg.valores || {};
    const s = estados.get(chave) || {
      email: cfg.email || "", senha: "", confirmo: false,
      plano: v.plano ?? p0.nome, setup: v.setup ?? p0.setup, mensalidade: v.mensalidade ?? p0.mensalidade, meses: v.meses ?? p0.meses
    };
    estados.set(chave, s);

    const msg = el("div", { className: "note", role: "status" }); msg.setAttribute("aria-live", "polite");
    const email = el("input", { type: "email", autocomplete: "off", spellcheck: false, maxLength: 200, placeholder: "e-mail do cliente", value: s.email });
    email.setAttribute("aria-label", "E-mail do cliente");
    const senha = el("input", { type: "text", autocomplete: "off", spellcheck: false, maxLength: SENHA_MAX, placeholder: `senha provisória (${SENHA_MIN} a ${SENHA_MAX})`, value: s.senha });
    senha.setAttribute("aria-label", "Senha provisória");
    const linhaDados = el("div", { className: "ct-act" }, campo("E-mail de acesso", email), campo("Senha provisória", senha));

    let plano, setup, mens, meses;
    const linhaPlano = el("div", { className: "ct-act" });
    if (lead) {
      plano = el("select", {});
      for (const p of planos) plano.append(el("option", { value: p.nome, text: p.nome, selected: p.nome === s.plano }));
      if (!planos.length) plano.append(el("option", { value: s.plano || "", text: s.plano || "(sem plano cadastrado)" }));
      setup = el("input", { type: "number", min: 0, step: "0.01", value: String(s.setup) });
      mens = el("input", { type: "number", min: 0, step: "0.01", value: String(s.mensalidade) });
      meses = el("input", { type: "number", min: 1, max: 60, step: 1, value: String(s.meses) });
      plano.onchange = () => {
        const p = planos.find(x => x.nome === plano.value); s.plano = plano.value;
        if (p) { s.setup = p.setup; s.mensalidade = p.mensalidade; s.meses = p.meses; setup.value = String(p.setup); mens.value = String(p.mensalidade); meses.value = String(p.meses); }
      };
      linhaPlano.append(campo("Plano", plano), campo("Implantação (R$)", setup), campo("Mensalidade (R$)", mens), campo("Meses", meses));
    } else {
      linhaPlano.append(el("span", { className: "note", text: `Plano ${v.plano || "–"} · implantação ${brl(v.setup)} · mensalidade ${brl(v.mensalidade)} · ${v.meses ?? "–"} meses (valores do contrato; para mudar, edite o contrato)` }));
    }

    const conf = el("input", { type: "checkbox", checked: !!s.confirmo });
    const rotConf = el("label", { className: "note" }, conf, " Confirmo: e-mail e senha provisória foram combinados com o cliente e os valores acima estão corretos.");
    const criar = el("button", { className: "pri", text: "Criar acesso ao painel" });
    const copiar = el("button", { text: "Copiar link do painel" });
    copiar.onclick = async () => { try { await navigator.clipboard?.writeText(PAINEL); msg.textContent = "Link copiado: " + PAINEL; } catch { msg.textContent = "Link do painel: " + PAINEL; } };

    email.oninput = () => { s.email = email.value; };
    senha.oninput = () => { s.senha = senha.value; };
    for (const [k, i] of [["setup", setup], ["mensalidade", mens], ["meses", meses]]) if (i) i.oninput = () => { s[k] = i.value; };
    conf.onchange = () => { s.confirmo = conf.checked; };

    criar.onclick = async () => {
      if (busy) return;
      const em = email.value.trim().toLowerCase();
      if (!EMAIL.test(em)) return void (msg.textContent = "Informe um e-mail válido.");
      const er = erroSenha(senha.value);
      if (er) return void (msg.textContent = er);
      const corpo = { email: em, senha: senha.value, nome: cfg.nome || "", confirmar: true };
      if (lead) {
        const su = numero(setup.value), me = numero(mens.value), mm = Number(meses.value);
        if (!(su >= 0) || !(me >= 0)) return void (msg.textContent = "Confira a implantação e a mensalidade.");
        if (!Number.isInteger(mm) || mm < 1 || mm > 60) return void (msg.textContent = "Os meses precisam estar entre 1 e 60.");
        Object.assign(corpo, { plano: plano.value, setup: su, mensalidade: me, meses: mm });
      }
      if (!conf.checked) return void (msg.textContent = "Marque a confirmação antes de criar o acesso.");
      if (!window.confirm(`Criar o acesso ao painel para ${em}? O cliente entra com esta senha provisória e é obrigado a trocá-la. Nenhum e-mail é enviado.`)) return;
      busy = true; criar.disabled = true; msg.textContent = "Criando o acesso…";
      try {
        const { data } = await cfg.sb.auth.getSession();
        const jwt = data?.session?.access_token;
        if (!jwt) throw new Error("sessão expirou; entre de novo");
        corpo[lead ? "lead_id" : "contrato_id"] = cfg.id;
        const r = await fetch("/api/painel-acesso", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + jwt }, body: JSON.stringify(corpo) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.erro || "não deu (" + r.status + ")");
        s.senha = ""; s.confirmo = false; senha.value = ""; conf.checked = false;
        const quando = j.usuario === "reaproveitado" ? "Este e-mail já tinha acesso: a senha dele NÃO foi alterada (ele entra com a senha que já usa)." : j.usuario === "senha_atualizada" ? "Acesso atualizado: vale a senha provisória que você acabou de digitar." : "Acesso criado.";
        msg.textContent = `${quando} Painel: ${PAINEL} — no primeiro login o cliente troca a senha${j.cadastro_pendente ? ", preenche o cadastro (CPF ou CNPJ) e a cobrança da implantação aparece no painel" : ""}.`;
        msg.append(" ", copiar);
        if (cfg.aoCriar) cfg.aoCriar(j);
      } catch (e) {
        msg.textContent = "Não deu: " + (e?.message || "erro");
      } finally { busy = false; criar.disabled = false; }
    };

    box.replaceChildren(
      el("h3", { text: "Acesso do cliente ao painel" }),
      linhaDados, linhaPlano,
      el("div", { className: "ct-act" }, rotConf),
      el("div", { className: "ct-act" }, criar, copiar),
      msg,
      el("p", { className: "note", text: "A senha provisória vale só para este cliente (nada de senha padrão). No primeiro login o painel obriga a trocá-la e depois pede o cadastro do cliente (CPF ou CNPJ). A cobrança da implantação só é gerada quando o cliente envia o cadastro; o pagamento libera o site. Nenhum e-mail é enviado ao cliente." })
    );
  }

  window.painelAcessoUI = { montar, erroSenha };
})();
