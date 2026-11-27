# JobPilot — Arquitetura (Fase 1)

## 1. Decisão de stack

| Opção | Prós | Contras |
|---|---|---|
| **Node/TypeScript + Playwright + SQLite (recomendada)** | Playwright é nativo em TS; um só runtime p/ scraping, executor e dashboard; Zod dá tipos + validação; SDK Claude oficial | Menos libs de NLP que Python |
| Python + Pydantic + Playwright | Ecossistema de dados/NLP, Pydantic excelente | Dois mundos (async Playwright + web UI); tipagem menos estrita |

Recomendação: **TypeScript**. Dashboard simples: Fastify + HTMX (sem build de front-end). PDF: renderizar HTML/CSS limpo -> PDF via Playwright (`page.pdf()`), single-column, fontes padrão, texto selecionável (ATS-friendly).

## 2. Árvore de pastas

```
botjo/
├─ CLAUDE.md
├─ package.json / tsconfig.json / vitest.config.ts / drizzle.config.ts
├─ .env.example
├─ .gitignore
├─ config/
│  ├─ jobpilot.json          # modo, filtros, pesos de score, rate limits
│  ├─ approvals.json         # allowlist p/ AUTO_APPLY (plataformas/empresas)
│  └─ sources.json           # fontes ativas e parâmetros de busca
├─ data/                     # (gitignored, exceto .example)
│  ├─ profile.json           # base factual do candidato
│  ├─ profile.example.json
│  └─ jobpilot.db
├─ output/                   # (gitignored) currículos/cartas por vaga
│  └─ <jobId>/{resume.md,resume.pdf,cover.md,answers.json,audit.json}
├─ playwright/.auth/         # (gitignored) storageState por plataforma
├─ src/
│  ├─ core/                  # config, logger, clock, errors, http c/ rate-limit, notifier
│  ├─ schemas/               # job-posting.ts, candidate-profile.ts, application-record.ts
│  ├─ connectors/
│  │  ├─ connector.ts        # interface Connector
│  │  ├─ greenhouse/ lever/ remotive/ gupy/ linkedin/ wellfound/ rss/
│  │  └─ registry.ts
│  ├─ scoring/
│  │  ├─ dedupe.ts           # dedupeKey, hash, fuzzy empresa+cargo
│  │  ├─ filters.ts          # eliminatórios (modalidade, regime, stack, salário)
│  │  ├─ scorer.ts           # 0-100 + prós/contras
│  │  └─ explain.ts
│  ├─ tailoring/
│  │  ├─ llm-client.ts       # interface + impl Claude
│  │  ├─ resume.ts / cover-letter.ts / screening-answers.ts
│  │  ├─ guard.ts            # trava anti-alucinação
│  │  ├─ render-md.ts / render-pdf.ts
│  │  └─ prompts/
│  ├─ executor/
│  │  ├─ platform-adapter.ts # interface PlatformAdapter
│  │  ├─ adapters/{greenhouse,lever,gupy,linkedin}.ts
│  │  ├─ session.ts          # storageState, detecção CAPTCHA/2FA => pausa+notifica
│  │  └─ humanize.ts         # delays com jitter
│  ├─ tracker/
│  │  ├─ db.ts / migrations/
│  │  ├─ state-machine.ts
│  │  ├─ repositories.ts     # jobs, applications, job_events, runs
│  │  └─ web/ (Fastify+HTMX) ou cli/
│  ├─ pipeline/              # orquestra ingest -> score -> tailor -> queue
│  └─ cli.ts
└─ tests/
   ├─ fixtures/<conector>/
   └─ unit/ integration/
```

## 3. Schemas (Zod; TypeScript derivado)

### JobPosting
```ts
const JobPosting = z.object({
  id: z.string(),                       // uuid interno
  dedupeKey: z.string(),                // hash(url normalizada) | hash(empresa+cargo+local)
  source: z.enum(['greenhouse','lever','remotive','gupy','linkedin','wellfound','rss','other']),
  sourceJobId: z.string().optional(),
  url: z.string().url(),
  applyUrl: z.string().url().optional(),
  title: z.string(),
  company: z.string(),
  location: z.string().optional(),
  workMode: z.enum(['remote','hybrid','onsite','unknown']),
  employmentType: z.enum(['CLT','PJ','international_contract','internship','other','unknown']),
  seniority: z.enum(['intern','junior','mid','senior','lead','unknown']).optional(),
  salary: z.object({ min: z.number().optional(), max: z.number().optional(),
                     currency: z.string(), period: z.enum(['month','year','hour']) }).optional(),
  descriptionText: z.string(),          // JD limpo
  descriptionHtml: z.string().optional(),
  techStack: z.array(z.string()).default([]),
  language: z.string().optional(),
  postedAt: z.string().datetime().optional(),
  fetchedAt: z.string().datetime(),
  raw: z.unknown().optional(),          // payload original p/ debug
});
```

### CandidateProfile (`data/profile.json`)
```ts
const CandidateProfile = z.object({
  basics: z.object({ fullName, email, phone, location, links: {linkedin, github, portfolio}, headline, summaryFacts: z.array(Fact) }),
  preferences: z.object({
    workModes: z.array(WorkMode), employmentTypes: z.array(EmploymentType),
    targetTitles: z.array(z.string()), mustHaveStack: z.array(z.string()),
    niceToHaveStack: z.array(z.string()), blockedStack: z.array(z.string()),
    blockedCompanies: z.array(z.string()), minSalary: Money.optional(),
    locations: z.array(z.string()), languages: z.array(z.string()),
  }),
  experience: z.array(z.object({
    id, company, title, location?, start: 'YYYY-MM', end: 'YYYY-MM'|null,
    bullets: z.array(z.object({ id, text, metrics: z.array(z.string()).optional(), tech: z.array(z.string()) })),
    tech: z.array(z.string()),
  })),
  education: z.array(...), certifications: z.array(...), projects: z.array(...),
  skills: z.array(z.object({ name, level?, years?, aliases: z.array(z.string()) })),
  languages: z.array(z.object({ name, level })),
  screeningFacts: z.object({                 // respostas factuais p/ formulários
    workAuthorization, noticePeriod, salaryExpectation, relocation, availability, ...
  }),
});
```
Todo item tem `id` estável — usado em `sourceIds` pela trava anti-alucinação.

### ApplicationRecord
```ts
const JobStatus = z.enum(['NEW','SCORED','TAILORED','QUEUED_REVIEW','APPLIED',
                          'INTERVIEW','REJECTED','SKIPPED','FAILED']);
const ApplicationRecord = z.object({
  id: z.string(),
  jobId: z.string(),
  status: JobStatus,
  mode: z.enum(['SUGGEST_ONLY','AUTO_APPLY']),
  score: z.number().min(0).max(100).optional(),
  scoreBreakdown: z.object({ pros: z.array(z.string()), cons: z.array(z.string()),
                             components: z.record(z.number()) }).optional(),
  eliminatedBy: z.array(z.string()).optional(),     // filtros que descartaram
  artifacts: z.object({ resumeMd, resumePdf, coverLetter, answers, auditReport }).partial(),
  guardReport: z.object({ passed: z.boolean(), violations: z.array(z.string()) }).optional(),
  approvedBy: z.enum(['user','allowlist']).optional(),
  approvedAt: z.string().datetime().optional(),
  appliedAt: z.string().datetime().optional(),
  failureReason: z.string().optional(),
  pausedFor: z.enum(['CAPTCHA','2FA','LOGIN','MANUAL']).optional(),
  createdAt, updatedAt,
});
```
Tabelas SQLite: `jobs` (unique `dedupeKey`), `applications` (unique `jobId` p/ status `APPLIED`), `job_events` (append-only: jobId, from, to, reason, ts, runId), `runs`, `source_cursors`.

## 4. Fluxo
`ingest (connectors) → normalize/validate → dedupe → filters → score → tailor (+guard) → QUEUED_REVIEW → [aprovação humana | allowlist] → executor (para antes do submit em SUGGEST_ONLY) → APPLIED`
