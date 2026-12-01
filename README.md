# CRM de leads WebCode

Site estático (sem build) publicado na Vercel. Banco, login e tempo real no Supabase (projeto `chhbavxlemczpaqmlzin`).

| Arquivo | Para quê |
|---|---|
| `index.html` | a tela do CRM |
| `db.js` | login + conexão com o Supabase |
| `config.js` | URL e chave publishable do Supabase (públicas) |
| `vendor/supabase.js` | supabase-js 2.119.2 (MIT), sem depender de CDN |
| `supabase/schema.sql` | tabelas `leads`, `runs`, `equipe` e regras de acesso |
| `biblia.js` | aba **Bíblia Comercial** (roteiros de cold call, WhatsApp, e-mail, follow-up, objeções, reunião) |
| `supabase/biblia.sql` | tabela `biblia` (só a equipe lê e grava) |
| `supabase/biblia-seed.sql` | conteúdo inicial da Bíblia (não sobrescreve blocos já editados) |

## Bíblia Comercial (`#biblia`)
Cada bloco é uma linha da tabela `biblia` (`data`: `section`, `order`, `title`, `kind` fala/whatsapp/email/objecao/nota, `niche` vazio/solar/arquitetura/personal, `text`, `behind`, `tip`, `updatedBy`, `updatedAt`). As seções ficam em `biblia.js`; os textos (inclusive preços) ficam só no banco, atrás do login.
Campos entre colchetes se preenchem com o lead escolhido: `[nome] [negócio] [nicho] [cidade] [bairro] [nota] [avaliações] [link] [eu]`. Links de WhatsApp saem em `https://api.whatsapp.com/send/?phone=...&text=...` (nunca wa.me).

## Acesso
Só entra quem tem usuário no Supabase **e** está na tabela `equipe`:

1. Supabase > Authentication > Users > Add user (e-mail + senha).
2. SQL Editor: `insert into public.equipe (user_id, nome) select id, 'Nome' from auth.users where email = 'email@dominio';`

## Deploy
Vercel > Add New > Project > importar `webcode-app/crm-webcode` > Framework "Other" > Deploy. Cada push na `main` publica sozinho.
