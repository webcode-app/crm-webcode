# Gestão WebCode (CRM)

Site estático (sem build) publicado na Vercel. Banco, login e tempo real no Supabase (projeto `chhbavxlemczpaqmlzin`).

| Arquivo | Para quê |
|---|---|
| `index.html` | a estrutura da tela (navegação lateral, estilos comuns) |
| `app.js` | navegação entre as telas, equipe, quem está logado e utilidades comuns |
| `inicio.js` | tela **Início**: agenda do dia (tarefas, próximos passos, cobranças, renovações, revisões) e números do mês |
| `funil.js` | **Funil de vendas** (quadro e tabela de leads, detalhe do lead, histórico de contatos, responsável) |
| `tarefas.js` | **Tarefas**: lista única da equipe (responsável, prazo, status, projeto), por prazo, pessoa, projeto ou quadro |
| `supabase/funil-v2.sql` | funil com 6 etapas, marcos como etiquetas e sequência padrão de tarefas por etapa (rodar depois do tarefas-v2) |
| `supabase/tarefas-v2.sql` | status e origem nas tarefas; os próximos passos dos leads viram tarefas (gatilho + migração repetível) |
| `financeiro.js` | **Financeiro**: entradas, saídas, resultado do mês, a receber/a pagar, gráfico de 6 meses e planilha |
| `metas.js` | **Metas** com progresso calculado pelo funil, contratos e financeiro |
| `supabase/gestao.sql` | tabelas `tarefas`, `lancamentos`, `metas` e a função `equipe_lista` |
| `db.js` | login + conexão com o Supabase |
| `config.js` | URL e chave publishable do Supabase (públicas) |
| `vendor/supabase.js` | supabase-js 2.119.2 (MIT), sem depender de CDN |
| `supabase/schema.sql` | tabelas `leads`, `runs`, `equipe` e regras de acesso |
| `biblia.js` | aba **Bíblia Comercial** (roteiros de cold call, WhatsApp, e-mail, follow-up, objeções, reunião) |
| `supabase/biblia.sql` | tabela `biblia` (só a equipe lê e grava) |
| `contratos.js` | aba **Contratos ativos** (fechar negócio, pagamentos, renovação, liberar/suspender o painel do cliente) |
| `supabase/contratos.sql` | tabelas `planos`, `contratos`, `pagamentos`, `contrato_eventos`, view `contratos_resumo` e a sincronização com o painel |
| `revisoes.js` | aba **Revisões** (fila de pedidos de ajuste dos clientes e créditos) |
| `supabase/creditos-asaas.sql` | compra de créditos pelo Asaas (`creditos_compras`, `credito_compra_criar`, baixa pelo webhook) |
| `supabase/revisoes.sql` | espelho dos pedidos/créditos do painel e funções `revisao_mudar`, `creditos_conceder`, `revisoes_sincronizar` |
| `paginas.js`, `supabase/paginas.sql` | módulo **Páginas criadas**: sites de leads ativos, criação, acessos e status; desativação reversível do site e painel |
| `ligacoes.js` | aba **Ligação** no lead: anotações que salvam sozinhas e gravação do microfone |
| `supabase/ligacoes.sql` | tabelas `ligacao_notas`, `gravacoes` e o bucket privado `ligacoes` (só a equipe) |
| `supabase/biblia-seed.sql` | conteúdo inicial da Bíblia (não sobrescreve blocos já editados) |

## Menu (5 seções)
**Hoje** (`#inicio`) · **Tarefas** (`#tarefas`) · **Vendas**: Funil (`#funil`) e Roteiros (`#biblia`) · **Clientes**: Contratos (`#contratos`), Revisões (`#revisoes`) e Páginas (`#paginas`) · **Empresa**: Financeiro (`#financeiro`) e Metas (`#metas`). As telas de uma seção aparecem como abas no topo; os links antigos continuam abrindo a mesma tela. No celular, as 5 seções ficam numa barra fixa embaixo.

## Tarefas (`supabase/tarefas-v2.sql`)
- Uma lista só. Cada tarefa tem responsável, prazo, status (`a_fazer`, `fazendo`, `feito`), prioridade e o projeto: um lead (`lead_id`), um cliente (`contrato_id`) ou nenhum (interna).
- O **próximo passo** do lead agora é a próxima tarefa aberta dele. Os agentes (prospecção, OpenBot) podem continuar gravando `nextStep`, `nextStepDate` e `nextStepResp` no lead: o gatilho `lead_passo_para_tarefa` cria ou atualiza a tarefa `origem = 'passo:<id do lead>'` (responsável pelo nome na tabela `equipe`). Um passo com texto novo reabre a tarefa.
- Rode uma vez no SQL Editor do CRM; pode repetir sem duplicar. Antes de rodar, o CRM mostra os próximos passos antigos e um aviso; nada some.
- Ficha do lead: abas **Resumo** (contato, etapa, quem cuida, tarefas do lead, histórico), **Ligação**, **Brief**, **Dados** e **Site e acesso**.

## Bíblia Comercial (`#biblia`)
Cada bloco é uma linha da tabela `biblia` (`data`: `section`, `order`, `title`, `kind` fala/whatsapp/email/objecao/nota, `niche` vazio/solar/arquitetura/personal, `text`, `behind`, `tip`, `updatedBy`, `updatedAt`). As seções ficam em `biblia.js`; os textos (inclusive preços) ficam só no banco, atrás do login.
Campos entre colchetes se preenchem com o lead escolhido: `[nome] [negócio] [nicho] [cidade] [bairro] [nota] [avaliações] [link] [eu]`. Links de WhatsApp saem em `https://api.whatsapp.com/send/?phone=...&text=...` (nunca wa.me).

## Revisões (`#revisoes`)
O cliente pede ajustes no painel do site (**Pedir revisão**); cada pedido usa créditos (normal 1, urgente 2; regras na tabela `creditos_regras` do webcode-sites). A cota mensal vem do contrato ativo e renova todo dia 1; créditos extras não vencem.
- A verdade fica no Supabase dos sites. Cada mudança lá chega aqui por `revisoes_receber` (pg_net + chave; aqui só o hash em `revisoes_sync_chave`).
- Daqui, **Salvar** (status/resposta) e **Conceder créditos** chamam `revisoes_acao` de lá pela `sync_config` (a mesma do contrato). O item fica "enviando ao painel…" até a confirmação voltar.
- Compra de créditos pelo Asaas (`supabase/creditos-asaas.sql`, depois do `asaas.sql`): o cliente escolhe um pacote no painel (preços em `creditos_pacotes` do webcode-sites), `credito_compra_criar` cria a cobrança com `externalReference` `credito:<id>` e o pagamento confirmado no webhook concede os créditos sozinho. Precisa de contrato com cliente no Asaas (CPF/CNPJ). Liga no webcode-sites com `update creditos_regras set compra_online = true`.
- Sem Asaas (ou se a cobrança falhar), o cliente compra pelo WhatsApp e a equipe concede aqui com o motivo **Compra**.

## Acesso
Só entra quem tem usuário no Supabase **e** está na tabela `equipe`:

1. Supabase > Authentication > Users > Add user (e-mail + senha).
2. SQL Editor: `insert into public.equipe (user_id, nome) select id, 'Nome' from auth.users where email = 'email@dominio';`

## Deploy
Vercel > Add New > Project > importar `webcode-app/crm-webcode` > Framework "Other" > Deploy. Cada push na `main` publica sozinho.

## Contratos ativos (`#contratos`)
- **Fechar negócio** no lead (ou **Novo contrato**) cria o contrato pelo plano escolhido (tabela `planos`, preços só no banco), a cobrança do setup e as mensalidades, e move o lead para "Fechado".
- Cada pagamento é confirmado à mão (com data). Situação calculada: ativo, em atraso (parcela vencida em aberto), suspenso ou encerrado.
- **Suspender acesso** / **Encerrar** bloqueiam o painel do cliente; o site continua no ar. **Liberar acesso** desfaz.
- **Renovação**: soma meses e gera as próximas mensalidades. O cliente vê o aviso no painel `aviso_dias` antes do fim.
- **Sincronização com o painel** (Supabase webcode-sites): a cada mudança no contrato, o banco do CRM chama `contrato_receber` de lá via `pg_net`, com um segredo guardado na tabela `sync_config` (sem acesso pelo navegador; lá fica só o hash). Um `pg_cron` reenvia tudo todo dia às 9h para atualizar atrasos. A coluna "Painel" mostra se a última sincronização deu certo.

## Gestão da empresa (`supabase/gestao.sql`)
Rode uma vez no SQL Editor do CRM. Só cria tabelas novas; não mexe em leads, contratos, pagamentos nem nas sincronizações com o painel. Antes de rodar, as telas Tarefas, Metas e as despesas do Financeiro mostram um aviso; o resto funciona.
- **Tarefas**: título, responsável (`equipe_lista`), prazo, prioridade, ligação opcional com lead ou contrato. Os próximos passos dos leads aparecem junto na tela de Tarefas e no Início.
- **Financeiro**: as parcelas dos contratos continuam em `pagamentos` (confirmar recebimento chama `confirmar_pagamento`, que avisa o painel). Despesas e receitas avulsas ficam em `lancamentos`; "Repetir todo mês" cria um lançamento por mês com o mesmo `serie`.
- **Metas**: `abordados` (1ª abordagem do lead no período), `reunioes` (lead entrou em "Reunião marcada" no período, guardado em `etapas` do lead a partir desta versão), `fechados` (contratos com início no período), `receita` (recebido no período) ou `manual`.
- **Leads**: cada mudança de etapa grava a data em `data.etapas` e uma linha em `data.historico`; a aba Atividade registra ligações e mensagens. O campo `data.resp` guarda quem da equipe cuida do lead.
- **Responsável pelo próximo passo**: `data.nextStepResp` guarda quem faz a tarefa do funil, separado de `data.resp` (responsável pelo lead). Em Tarefas, **Atribuir sugestões** oferece WebCode para criação/revisão, Pedro para ligações e Rafael para reunião/venda; cada atribuição pode ser editada ou limpa em Tarefas ou na ficha do lead.

## Páginas criadas (`#paginas`)
- Rode `supabase/paginas.sql` no Supabase do CRM depois de `contratos.sql` e `revisoes.sql`; no banco webcode-sites, rode `supabase/migrations/2026-12-02-paginas-crm.sql`.
- A sincronização usa as chaves já configuradas em `sync_config` e `crm_sync_config`. Data vem de `clientes.criado_em`, status de `clientes.status`, acessos do total de eventos `eventos.tipo = 'visita'` (não são visitantes únicos).
- **Remover página e painel** é reversível. O site deixa de abrir e membros perdem acesso de edição; registros, contratos, revisões, contatos, métricas e fotos continuam preservados. Clientes com qualquer contrato são recusados. **Restaurar** devolve o status anterior. Nenhum dado é apagado.
- MN Arquitetura está cadastrada no webcode-sites; LF Energia Solar ainda não tem registro correspondente em `webcode-sites.public.clientes`, então ela só será listada depois do cadastro e da sincronização. Nenhum dado dos clientes de teste foi alterado.

## Cobrança e avisos automáticos
- `supabase/avisos.sql`: avisos de mensalidade e renovação (e-mail por Brevo/Resend + fila de WhatsApp no CRM), rotina diária no pg_cron.
- `supabase/asaas.sql` + `api/asaas.js`: cobranças no Asaas (Pix, boleto ou cartão), webhook que confirma o pagamento sozinho e suspensão automática do painel por atraso (o site continua no ar).
- Ordem para aplicar no banco: `contratos.sql`, `avisos.sql`, `asaas.sql`. Depois, na aba Contratos ativos > Cobrança pelo Asaas, cole a chave da API e configure o webhook no Asaas com a URL e o token mostrados ali.

## Ligações (`supabase/ligacoes.sql`)
Rode uma vez no SQL Editor do CRM (pode repetir). Aba **Ligação** no painel do lead:
- **Anotações**: salvam sozinhas 0,8 s depois de parar de digitar, com data e autor. **Nova anotação** começa outra; as antigas podem ser editadas ou apagadas.
- **Gravar ligação**: usa o microfone do navegador (celular no viva-voz perto do computador). Iniciar, pausar, parar, cronômetro; a gravação continua se o painel fechar (barra fixa embaixo). Formato: webm/opus no Chrome, Edge e Firefox; m4a no Safari/iPhone; 32 kbps (~14 MB por hora).
- O áudio sobe em partes de 10 s para `ligacoes/<lead>/<id>/partes/` enquanto grava. Ao parar, vira um arquivo só (`ligacao.webm` ou `.m4a`) e as partes são apagadas. Se a aba fechar no meio, a gravação aparece como "interrompida" e **Recuperar áudio** junta as partes.
- Bucket privado: ouvir e baixar usam links assinados de 1 h/10 min, só para quem está na `equipe`.
- Para transcrever: **Baixar** no card e mandar o arquivo para o assistente (Whisper aceita webm e m4a).

## Funil v2 (`supabase/funil-v2.sql`)

Etapas: **Novo → Em contato → Reunião → Proposta → Fechado | Perdido**. Os marcos (Site pronto, Respondeu, Viu o site, Sem resposta) viram etiquetas no cartão e se marcam na ficha do lead.

- Agentes que ainda gravam nomes antigos (Coletado, Site gerado, Viu o site...) são convertidos pelo gatilho `lead_funil_v2`. A etapa antiga fica em `data.etapaAntiga`.
- Todo lead novo ganha a sequência de "Novo" (tabela `sequencias`, editável no SQL Editor). Entrar em Reunião ou Proposta cria a sequência da etapa e conclui a cadência anterior. Fechado ou Perdido conclui as tarefas da sequência.
- Tarefas da sequência têm `origem = seq:<lead>:<etapa>:<ordem>`, então nada se duplica.
