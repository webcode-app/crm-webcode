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
  css.textContent = `#crm-login{position:fixed;inset:0;background:rgba(15,23,42,.85);display:flex;align-items:center;justify-content:center;z-index:9999;font-family:system-ui,sans-serif}
#crm-login form{background:#fff;padding:28px;border-radius:12px;width:min(340px,90vw);display:flex;flex-direction:column;gap:10px}
#crm-login h2{margin:0 0 6px;font-size:18px}#crm-login input{padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px}
#crm-login button{padding:10px;border:0;border-radius:8px;background:#0f172a;color:#fff;font-size:15px;cursor:pointer}
#crm-login .msg{color:#b91c1c;font-size:13px;min-height:16px}
#crm-logout{position:fixed;right:12px;bottom:12px;z-index:50;padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;font-size:12px;cursor:pointer}`;
  document.head.appendChild(css);

  function showLogin() {
    return new Promise(resolve => {
      const box = document.createElement("div");
      box.id = "crm-login";
      box.innerHTML = `<form><h2>CRM WebCode</h2><input type="email" placeholder="E-mail" required autocomplete="username">
<input type="password" placeholder="Senha" required autocomplete="current-password"><button>Entrar</button><div class="msg"></div></form>`;
      document.body.appendChild(box);
      const [email, pass] = box.querySelectorAll("input");
      const msg = box.querySelector(".msg");
      box.querySelector("form").onsubmit = async ev => {
        ev.preventDefault(); msg.textContent = "Entrando...";
        const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) { msg.textContent = "E-mail ou senha incorretos."; return; }
        box.remove(); resolve();
      };
    });
  }

  function addLogout() {
    const b = document.createElement("button");
    b.id = "crm-logout"; b.textContent = "Sair";
    b.onclick = async () => { await sb.auth.signOut(); location.reload(); };
    document.body.appendChild(b);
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
    addLogout();
    // Conta sem linha na tabela "equipe": o RLS devolve lista vazia sem erro. Avisa em vez de mostrar CRM vazio.
    const { data: membro } = await sb.from("equipe").select("user_id").maybeSingle();
    if (!membro) {
      const { data: u } = await sb.auth.getUser();
      const aviso = document.createElement("div");
      aviso.id = "crm-login";
      aviso.innerHTML = `<form><h2>Acesso ainda não liberado</h2><p style="margin:0;font-size:14px;line-height:1.4">A conta <b></b> entrou, mas ainda não faz parte da equipe do CRM. Peça ao Rafael para liberar e depois recarregue a página.</p><button type="button">Sair</button></form>`;
      aviso.querySelector("b").textContent = u?.user?.email || "";
      aviso.querySelector("button").onclick = async () => { await sb.auth.signOut(); location.reload(); };
      document.body.appendChild(aviso);
    }
    window.__resolveDb(adapter);
  })();
}
