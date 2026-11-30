# JobPilot (`botjo`)

Agente local de busca de vagas, triagem, currículo sob medida e candidatura assistida.
Arquitetura e schemas detalhados: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Stack (proposta, confirmar na Fase 2)
- Node.js 22 LTS + TypeScript (strict) — ESM
- Zod (schemas + validação em runtime; tipos derivados via `z.infer`)
- Playwright (executor e conectores que exigem navegador)
- SQLite via `better-sqlite3` + Drizzle ORM (migrations versionadas)
- Vitest (testes), Pino (logs estruturados JSON), ESLint + Prettier
- LLM: **Google Gemini** (`@google/genai`, padrão `gemini-3.5-flash-lite`) atrás da interface `LlmClient` (`src/tailoring/llm-client.ts`). Anthropic continua disponível como provedor alternativo. Provedor escolhido por `LLM_PROVIDER` (`gemini` | `anthropic`) em `src/llm/index.ts`; novos provedores = nova classe que implementa `LlmClient`.
- Variáveis (`.env`): `GEMINI_API_KEY`, `GEMINI_MODEL` (opcional), `LLM_PROVIDER` (opcional), `ANTHROPIC_API_KEY` (só se usar Anthropic). O `.env` nunca é commitado.
- Dashboard: Fastify + HTMX (ou CLI com `@clack/prompts`) — decidir na Fase 4

## Regras inegociáveis
1. **Human-in-the-loop.** Dois modos: `SUGGEST_ONLY` (padrão) e `AUTO_APPLY`.
   - `SUGGEST_ONLY`: busca, pontua, gera currículo e coloca em `QUEUED_REVIEW`. O executor preenche o formulário e **para antes do botão final de envio**.
   - `AUTO_APPLY`: só para plataformas/vagas presentes em `config/approvals.json` (allowlist explícita). Qualquer ausência na allowlist => comportamento `SUGGEST_ONLY`.
   - O modo é lido de config; nunca inferido pelo código ou pelo LLM. Default em qualquer erro de config = `SUGGEST_ONLY`.
2. **Zero alucinação em currículos.** A fonte única de fatos é `data/profile.json`.
   - O LLM só pode reordenar, selecionar, destacar e reescrever a linguagem de fatos existentes.
   - Proibido inventar empresas, cargos, datas, métricas, tecnologias, certificações, idiomas.
   - **Trava obrigatória (`tailoring/guard`)**: toda saída é validada contra o perfil — empresas, cargos, datas, números e tecnologias do texto gerado devem existir no perfil (ou em um glossário de sinônimos explícito). Falhou => documento rejeitado, nada é salvo como `TAILORED`.
   - Cada bullet gerado carrega `sourceIds` apontando para itens do perfil (rastreabilidade).
   - Dado ausente no perfil em pergunta de triagem => resposta `NEEDS_HUMAN`, nunca chute.
3. **Anti-bloqueio e resiliência.**
   - Rate limit por domínio (token bucket configurável), delays humanizados com jitter, respeitar `robots.txt`/ToS e preferir APIs/feeds oficiais a scraping.
   - CAPTCHA/2FA/login desafiado => pausar a tarefa, notificar o usuário, persistir estado e retomar depois; nunca tentar burlar.
   - Retry com backoff exponencial limitado; falhas viram `FAILED` com motivo, nunca loop infinito.
   - **Idempotência**: chave canônica por vaga (`dedupeKey` = hash de URL normalizada; fallback empresa+cargo+localização normalizados). Nunca processar nem candidatar duas vezes. `APPLIED` é terminal e protegido por constraint única no banco.
4. **Observabilidade.** Logs JSON estruturados (Pino) com `jobId`, `source`, `stage`, `runId`. Todo estado da vaga tem transição registrada em `job_events` (append-only).
   - Estados: `NEW → SCORED → TAILORED → QUEUED_REVIEW → APPLIED → INTERVIEW | REJECTED`; laterais: `SKIPPED`, `FAILED`.
   - Transições ilegais lançam erro (máquina de estados em `tracker/state-machine.ts`).

## Segurança e privacidade
- `data/profile.json`, `data/*.db`, `.env`, `playwright/.auth/` e `output/` estão no `.gitignore`. Nunca commitar dados pessoais ou sessões.
- Credenciais só via variáveis de ambiente / `.env`; nunca em logs. Redigir PII nos logs (Pino `redact`).
- Sessões de navegador persistentes (storageState) ficam locais.

## Padrões de código
- TypeScript `strict`, sem `any` (use `unknown` + Zod). Funções puras sempre que possível; efeitos colaterais isolados em bordas (I/O, rede, navegador, LLM).
- Módulos desacoplados por interfaces: `Connector`, `Scorer`, `Tailorer`, `PlatformAdapter`, `LlmClient`, `Clock`, `Notifier`. Dependências injetadas, sem singletons globais.
- Todo dado externo é validado com Zod na fronteira e normalizado para `JobPosting`.
- Novo conector = um arquivo em `src/connectors/<nome>/` implementando `Connector` + fixtures gravadas em `tests/fixtures/<nome>/`. Testes **nunca** acessam a rede real; usar fixtures.
- Testes obrigatórios para: dedupe, filtros eliminatórios, score, máquina de estados, trava anti-alucinação (incluindo casos adversariais), idempotência de candidatura.
- Adaptadores do executor devem ter modo `dryRun` (preenche e para) e nunca clicar em envio final sem `approved === true` + modo permitido.
- Nomes em inglês no código; textos de UI/CLI e docs em português (pt-BR).
- Commits pequenos e incrementais (Conventional Commits). Um módulo por vez, com testes.
- Configuração em `config/*.json` validada por Zod; sem valores mágicos no código.

## Comandos (npm)
`npm test` · `npm run lint` · `npm run typecheck` · `npm run jobpilot -- run` (ingest → dedupe → filtros → score) · `npm run jobpilot -- list`

## Notas da Fase 2
- `JobPosting` ganhou `contentKey` (dedupe entre fontes: empresa+cargo+local).
- Remotive: API pública com uso moderado; manter poucas consultas por dia e `url` apontando para o Remotive (atribuição).
- Vagas remotas com restrição de região (ex.: "USA Only") são eliminadas por `preferences.remoteRegionsOk`.
- `minSalary: []` no perfil = sem filtro salarial. Salário desconhecido nunca elimina, só rebaixa a nota.
- Placeholders `[PREENCHER]` no perfil devem ser rejeitados pela trava anti-alucinação (Fase 3).

## Fases
1. CLAUDE.md + stack + árvore + schemas (este documento) ✅
2. Init, `data/profile.json` template, ingestão + scoring com testes ✅
3. Gerador de currículo/cover letter ATS-friendly + trava anti-alucinação ✅ (`npm run jobpilot -- tailor [n]`, requer `GEMINI_API_KEY` e `npx playwright install chromium` p/ PDF)
   - Fluxo manual (sem API): `export-prompt <jobId>` gera o prompt p/ colar no chat do Gemini; `import-tailored <jobId> <arquivo.json>` valida o JSON na MESMA trava `tailoring/guard` e só então grava os documentos e leva a vaga a `QUEUED_REVIEW`. O prompt exportado nunca inclui contato/PII. Botão equivalente na tela de inspeção do dashboard.
4. Executor Playwright + dashboard de revisão e aprovação ✅ (`npm run jobpilot -- dashboard` → http://localhost:3000)
   - Política de envio em `src/executor/policy.ts`: envio final só com `AUTO_APPLY` + allowlist (`config/approvals.json`) + aprovação humana. Caso contrário preenche e para.
   - CAPTCHA, login ou pergunta obrigatória sem resposta (`NEEDS_HUMAN`) => pausa, notifica e registra em `job_events`. Nunca chuta resposta.
   - Dashboard só em 127.0.0.1; POSTs exigem header HTMX (anti-CSRF); arquivos servidos por whitelist.

## Localidades e modalidade (perfil)
- Remoto sempre aceito. Híbrido/presencial só em `preferences.onsiteLocations` (hoje: Baixada Santista e São Paulo capital). O casamento é por CIDADE (`locationMatchesCity`): "Campinas, São Paulo" ou "Região Metropolitana" NÃO casam com "São Paulo".
- `preferredWorkModes` é ordenado e define a prioridade na nota: 1º = 100%, 2º = 85%; fora da lista, remoto 100% e demais 70%.
- A residência declarada (`basics.location`) não muda por aceitar vagas em outra cidade; a trava anti-alucinação rejeita textos que afirmem moradia, mudança ou disponibilidade de local não declaradas.
- `npm run jobpilot -- rescore [--dry]` reavalia SCORED e vagas descartadas pelo pipeline com as regras atuais (não reabre vagas puladas manualmente).

## Netlify (somente leitura)
- Só o snapshot estático (`src/web/snapshot.ts` → `dist-web/`) é publicado, atrás de Basic Auth (`netlify/edge-functions/auth.ts`, falha fechada). Veja `docs/NETLIFY.md`.
- Snapshot NUNCA inclui perfil, contato, currículos, respostas, banco, `.env` nem caminhos locais; sem JS/HTMX/ações. Qualquer campo novo no snapshot exige teste em `tests/unit/web.test.ts`.
- Chaves de API e `data/profile.json` nunca vão para o Netlify nem para o repositório.
