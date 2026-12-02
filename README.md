# Empório Milão — código e operação

O [painel das assistentes](https://emporio-milao-goiania.cromsolucoesdigitais.workers.dev/?vendas=1) faz parte da loja. Entre com uma conta da equipe e abra **Painel de vendas** no menu da conta.

### Skills do projeto

As skills usadas no desenvolvimento estão registradas em `skills.lock.json`, com a origem e a revisão de cada coleção. Em uma nova cópia do repositório, com Python e Codex instalados, execute `python scripts/install_project_skills.py`. O instalador coloca as skills em `.agents/skills/` nesta pasta. Os arquivos de cada coleção seguem os termos do respectivo repositório.

## Estrutura
- `index.html`: ponto de entrada da loja.
- `src/css/styles.css`: estilos e identidade visual.
- `src/js/app.js`: interface, autenticação Supabase e fluxos de loja/ADM/vendas.
- `supabase/migrations/`: migrations SQL versionadas.
- `docs/SECURITY.md`: limites de acesso e checklist operacional.

## Tecnologias
Frontend estático em HTML, CSS e JavaScript (ES modules). **Não existe código Java neste projeto**; JavaScript é uma linguagem diferente. A loja e a rota `/api/catalog` são publicadas no Cloudflare Workers. O Supabase fornece dados, autenticação e controle de acesso (PostgreSQL/Auth/RLS).

## Banco de dados e migrations
O histórico remoto do Supabase está registrado em `docs/REMOTE_MIGRATION_HISTORY.md`. Há scripts históricos aplicados em produção que ainda precisam ser recuperados para que o banco possa ser reconstruído integralmente do zero; não recrie esses SQLs por suposição.

## Desenvolvimento
Use `npm --prefix cloudflare ci`, `npm --prefix cloudflare run build` e `npm --prefix cloudflare run dev` para rodar localmente. O Worker serve apenas o pacote `public-build` e executa `/api/catalog` separadamente. A branch `main` aciona o deploy automático na Cloudflare. As prévias exigem Cloudflare Access.

## Segredos
Nunca commitar arquivos `.env`, tokens, senhas, service-role/secret keys, dumps com dados pessoais ou planilhas de estoque contendo informações internas. O frontend pode conter apenas a chave Supabase publishable/anon, pois ela é pública por definição e deve sempre estar protegida por RLS e grants mínimos.

## Catálogo visual e atendimento
- `src/css/premium.css`: nova direção de arte da vitrine e das áreas de atendimento.
- `supabase/functions/centralize-product-images/index.ts`: importação autenticada das fotos de catálogo para o bucket `product-images`, com allowlist de domínios e validação administrativa.
- O ADM permite editar nome, categoria, preço atual, preço de referência promocional e imagem. Se o preço atual for maior ou igual ao anterior, o preço de referência é removido e somente o preço atual é exibido.
- O acesso de vendas é uma rota independente em `/?vendas=1`, com busca de produtos e registro integrado ao mesmo fluxo financeiro de pedidos.
