// Conexão do CRM com o Supabase (login + leitura/gravação em tempo real).
// Mantém a mesma "cara" do banco antigo do artefato: collection().onSnapshot, doc().set/update/delete.
const createClient = window.supabase?.createClient; // vendor/supabase.js (supabase-js 2.119.2)

const cfg = window.CRM_CONFIG || {};
const ok = createClient && cfg.url && cfg.anonKey && !String(cfg.url).includes("COLE_AQUI");
if (!ok) { window.__resolveDb(null); }
else start();

function err(e) { return { code: e?.code || "erro", message: e?.message || String(e) }; }

function start() {
  const sb = createClient(cfg.url, cfg.anonKey);

  const css = document.createElement("style");
  css.textContent = `#crm-login{position:fixed;inset:0;background:#0b1f4b;display:flex;align-items:center;justify-content:center;z-index:9999;font-family:"Red Hat Text",system-ui,sans-serif;padding:16px}
#crm-login form{background:#fff;color:#0b1630;padding:28px;border-radius:14px;width:min(360px,100%);display:flex;flex-direction:column;gap:12px;box-shadow:0 24px 48px -24px rgba(0,0,0,.5)}
#crm-login .lg{display:flex;align-items:center;gap:10px;font:700 20px/1 "Red Hat Display",system-ui,sans-serif;margin-bottom:6px}
#crm-login .lg i{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;background:#d40f58;color:#fff;font-style:normal;font-size:16px}
#crm-login h2{margin:0;font:700 18px/1.2 "Red Hat Display",system-ui,sans-serif}
#crm-login p{margin:0;font-size:14px;line-height:1.45;color:#56627f}
#crm-login label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#56627f}
#crm-login input{padding:10px;border:1px solid #cdd3e1;border-radius:8px;font:inherit;font-size:16px;color:#0b1630;background:#fff}
#crm-login input:focus-visible,#crm-login button:focus-visible{outline:3px solid #d40f58;outline-offset:2px}
#crm-login button{padding:11px;border:0;border-radius:8px;background:#d40f58;color:#fff;font:inherit;font-size:15px;font-weight:600;cursor:pointer}
#crm-login button:hover{background:#b80c4b}
#crm-login .msg{color:#b80c4b;font-size:13px;min-height:18px}`;
  document.head.appendChild(css);
  const LOGO = `<div class="lg"><i>W</i>WebCode</div>`;

  function showLogin() {
    return new Promise(resolve => {
      const box = document.createElement("div");
      box.id = "crm-login";
      box.innerHTML = `<form>${LOGO}<h2>Entrar na gestão</h2><label>E-mail<input type="email" required autocomplete="username"></label>
<label>Senha<input type="password" required autocomplete="current-password"></label><button>Entrar</button><div class="msg" role="alert"></div></form>`;
      document.body.appendChild(box);
      const [email, pass] = box.querySelectorAll("input");
      const msg = box.querySelector(".msg");
      email.focus();
      box.querySelector("form").onsubmit = async ev => {
        ev.preventDefault(); msg.textContent = ""; box.querySelector("button").textContent = "Entrando…";
        const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        box.querySelector("button").textContent = "Entrar";
        if (error) { msg.textContent = "E-mail ou senha incorretos. Confira e tente de novo."; return; }
        box.remove(); resolve();
      };
    });
  }

  async function fetchAll(table) {
    const rows = []; const page = 1000;
    for (let from = 0; ; from += page) {
      const { data, error } = await sb.from(table).select("id,data").range(from, from + page - 1);
      if (error) throw err(error);
      rows.push(...data);
      if (data.length < page) return rows;
    }
  }

  const adapter = {
    collection(table) {
      return {
        onSnapshot(cb, onErr) {
          let t;
          const load = async () => {
            try {
              const rows = await fetchAll(table);
              cb({ metadata: { fromCache: false }, docs: rows.map(r => ({ id: r.id, data: () => r.data })) });
            } catch (e) { onErr && onErr(e); }
          };
          load();
          const ch = sb.channel("rt-" + table)
            .on("postgres_changes", { event: "*", schema: "public", table }, () => { clearTimeout(t); t = setTimeout(load, 300); })
            .subscribe();
          return () => sb.removeChannel(ch);
        }
      };
    },
    doc(path) {
      const [table, id] = path.split("/");
      return {
        async get() {
          const { data, error } = await sb.from(table).select("data").eq("id", id).maybeSingle();
          if (error) throw err(error);
          return { exists: !!data, id, data: () => data?.data };
        },
        async set(obj) {
          const { error } = await sb.from(table).upsert({ id, data: obj, updated_at: new Date().toISOString() });
          if (error) throw err(error);
        },
        async update(changes) {
          const { data, error } = await sb.from(table).select("data").eq("id", id).maybeSingle();
          if (error) throw err(error);
          if (!data) throw { code: "not_found", message: "Registro não existe" };
          const { error: e2 } = await sb.from(table).update({ data: { ...data.data, ...changes }, updated_at: new Date().toISOString() }).eq("id", id);
          if (e2) throw err(e2);
        },
        async delete() {
          const { error } = await sb.from(table).delete().eq("id", id);
          if (error) throw err(error);
        }
      };
    }
  };

  (async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) await showLogin();
    // Conta sem linha na tabela "equipe": o RLS devolve listas vazias sem erro. Avisa em vez de mostrar tudo vazio.
    const { data: membro } = await sb.from("equipe").select("user_id").maybeSingle();
    if (!membro) {
      const { data: u } = await sb.auth.getUser();
      const aviso = document.createElement("div");
      aviso.id = "crm-login";
      aviso.innerHTML = `<form>${LOGO}<h2>Acesso ainda não liberado</h2><p>A conta <b></b> entrou, mas ainda não faz parte da equipe. Peça ao Rafael para liberar e depois recarregue a página.</p><button type="button">Sair</button></form>`;
      aviso.querySelector("b").textContent = u?.user?.email || "";
      aviso.querySelector("button").onclick = async () => { await sb.auth.signOut(); location.reload(); };
      document.body.appendChild(aviso);
    }
    window.crmSb = sb; // usado por app.js e pelos módulos (tabelas com colunas e funções do banco)
    window.__resolveDb(adapter);
  })();
}
