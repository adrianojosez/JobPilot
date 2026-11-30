# JobPilot no Netlify

**Resumo:** no Netlify roda um **snapshot estático, somente leitura e protegido por senha** do funil de vagas.
O dashboard completo (aprovar, pular, candidatar), o SQLite, o Playwright/Chromium, o `tailor`/`rescore`
e as chaves de API continuam **locais**. Nenhum dado pessoal vai para o repositório nem para o site.

## O que cabe (e não cabe) no Netlify

| Componente | Netlify? | Motivo |
|---|---|---|
| Páginas do funil/fila/detalhe da vaga | ✅ estático | HTML puro gerado localmente (`export-web`) |
| Proteção por senha | ✅ Edge Function | Basic Auth, falha fechada (sem senha configurada o site fica bloqueado) |
| Fastify (dashboard com ações) | ❌ | Exige servidor contínuo; Functions são efêmeras e com limite de tempo |
| SQLite (`data/jobpilot.db`) | ❌ | Disco efêmero e somente leitura nas Functions: nada persiste entre execuções |
| Playwright / Chromium | ❌ | Binário de centenas de MB, janela **visível** para você resolver CAPTCHA/login, execuções longas |
| `tailor` (Gemini) e `rescore` | ❌ local | Precisam do `data/profile.json` e das chaves; não devem existir em servidor público |
| Currículos, cartas, respostas de triagem | ❌ | Contêm e-mail, telefone e links: ficam só em `output/` local |

Ou seja: o Netlify serve para **consultar o funil de qualquer lugar**. Quem decide e age (aprovar, preencher
formulário, enviar) é sempre o dashboard local, que mantém a revisão humana exigida pelo projeto.

## O que o snapshot contém

Incluído: empresa, cargo, local, regime/modalidade, descrição da vaga (anúncio público), nota, prós/contras e
histórico de estados. Vagas `SKIPPED` entram só na contagem.

Nunca incluído: `data/profile.json`, contato, currículo/cover/mensagem, `answers.json`, `audit.json`, banco,
`.env`, caminhos locais (removidos/anonimizados dos motivos de eventos), e-mails e telefones.
A página não tem JavaScript, formulários nem HTMX (CSP `default-src 'none'`).

## Variáveis de ambiente

Painel do Netlify → **Site configuration → Environment variables → Add a variable**:

| Variável | Valor | Escopo |
|---|---|---|
| `SITE_USER` | usuário de acesso ao site | Functions/Edge (runtime) |
| `SITE_PASSWORD` | senha longa e única (gerador de senhas) | Functions/Edge (runtime) |

Sem as duas, **o site responde 503 e nada é servido**.

**Não cadastre** `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` nem nada do `.env` no Netlify: o site não usa e
qualquer segredo lá aumenta a superfície de risco. Elas ficam só no `.env` local (ignorado pelo git).

## Publicar (passo a passo)

1. **Uma vez:** `npx netlify login` e, na pasta do projeto, `npx netlify init` (ou `npx netlify link` se já criou
   o site no painel). Escolha **deploy manual**; não precisa conectar o repositório.
2. No painel, cadastre `SITE_USER` e `SITE_PASSWORD` (tabela acima).
3. **A cada atualização**, localmente:
   ```bash
   npm run jobpilot -- run          # (opcional) coleta e pontua
   npm run jobpilot -- export-web   # gera dist-web/ (ignorado pelo git)
   npx netlify deploy --prod --dir dist-web
   ```
4. Abra a URL do site e entre com `SITE_USER`/`SITE_PASSWORD`.

Se conectar o repositório ao Netlify (deploy via Git), o build (`scripts/build-placeholder.mjs`) publica só uma
página "snapshot ainda não publicado", porque os dados não estão no repositório, e a senha continua exigida.

## Como convive com o fluxo local

```
coleta → rescore → tailor → dashboard local (aprovar/executor)      [seu computador]
                      └──► export-web → dist-web/ → netlify deploy   [consulta web, só leitura]
```
O snapshot é uma foto do momento; para atualizar basta repetir o passo 3. Ações feitas na web não existem.

## Cuidados

- O link e a senha dão acesso a quais vagas você acompanha: use senha forte e não compartilhe.
- Se um dia precisar de ações na web, o caminho seguro é hospedar o dashboard em uma máquina sua
  (VPS/PC ligado) atrás de VPN/Tailscale, nunca em Functions. Isso é uma decisão separada.
- `resposta.json` (raiz) estava versionado e contém texto derivado do perfil; agora está no `.gitignore`.
  Para parar de versioná-lo: `git rm --cached resposta.json` (e faça o commit quando quiser).
- Netlify Basic Auth via Edge Function funciona no plano gratuito; a "Password Protection" nativa do painel é de planos pagos.
