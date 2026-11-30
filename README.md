# JobPilot

Agente local de busca de vagas, triagem, currículo sob medida e candidatura assistida.
Regras de projeto e arquitetura: [CLAUDE.md](CLAUDE.md) e [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> Padrão seguro: modo `SUGGEST_ONLY`. O sistema nunca envia candidatura sozinho.

## Requisitos
- Node.js 22+
- Chave gratuita do Google Gemini (AI Studio)

## Configuração
```bash
npm install
npx playwright install chromium   # PDF e executor
cp .env.example .env              # no Windows: copy .env.example .env
```

Edite o `.env`:

| Variável | Descrição | Padrão |
|---|---|---|
| `GEMINI_API_KEY` | Chave do Google AI Studio (https://aistudio.google.com/apikey) | — (obrigatória) |
| `GEMINI_MODEL` | Modelo Gemini usado no tailoring | `gemini-3.5-flash-lite` |
| `LLM_PROVIDER` | `gemini` ou `anthropic` | `gemini` |
| `ANTHROPIC_API_KEY` | Só se `LLM_PROVIDER=anthropic` | — |
| `LOG_LEVEL` | Nível dos logs (pino) | `info` |

Preencha seus dados factuais em `data/profile.json` (modelo em `data/profile.example.json`).
O arquivo é validado por Zod e **nunca** é commitado.

## Uso
```bash
npm run jobpilot -- run                 # coleta, deduplica, filtra e pontua vagas
npm run jobpilot -- list                # vagas pontuadas
npm run jobpilot -- tailor 2            # gera currículo/carta de 2 vagas via Gemini (com trava anti-alucinação)
npm run jobpilot -- dashboard           # http://localhost:3000
```

### Fluxo manual (sem chamar a API)
```bash
npm run jobpilot -- export-prompt <jobId> > prompt.txt       # cole no chat do Gemini
# salve o JSON da resposta em resposta.json
npm run jobpilot -- import-tailored <jobId> resposta.json   # valida na trava e gera os arquivos
```
O `jobId` pode ser um prefixo único (veja `list`). O prompt exportado traz só a vaga e os fatos do
perfil com IDs — sem e-mail, telefone ou links. No dashboard há o botão equivalente na inspeção da vaga.

## Testes
```bash
npm test && npm run typecheck && npm run lint
```

## Versão web (Netlify, somente leitura)
O dashboard completo, o banco, o Playwright e as chaves ficam locais. No Netlify vai só um **snapshot estático
protegido por senha** (`SITE_USER` / `SITE_PASSWORD`), sem currículos, contatos nem respostas:
```bash
npm run jobpilot -- export-web && npx netlify deploy --prod --dir dist-web
```
Detalhes, limitações e variáveis de ambiente: [docs/NETLIFY.md](docs/NETLIFY.md).
