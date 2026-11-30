import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { Mode } from '../schemas/application-record';
import { CandidateProfile } from '../schemas/candidate-profile';

export const AppConfig = z.object({
  mode: Mode.default('SUGGEST_ONLY'),
  minScore: z.number().min(0).max(100).default(50),
  /** pesos do score; devem somar 100 */
  weights: z
    .object({
      stack: z.number(),
      title: z.number(),
      workMode: z.number(),
      seniority: z.number(),
      salary: z.number(),
      employment: z.number(),
      freshness: z.number(),
    })
    .default({
      stack: 40,
      title: 15,
      workMode: 15,
      seniority: 10,
      salary: 10,
      employment: 5,
      freshness: 5,
    }),
  maxJobAgeDays: z.number().default(45),
  http: z
    .object({
      /** intervalo mínimo entre requisições ao mesmo host (ms) */
      minIntervalMs: z.number().default(1500),
      jitterMs: z.number().default(700),
      maxRetries: z.number().default(3),
      timeoutMs: z.number().default(20000),
    })
    .default({ minIntervalMs: 1500, jitterMs: 700, maxRetries: 3, timeoutMs: 20000 }),
  dbPath: z.string().default('data/jobpilot.db'),
});
export type AppConfig = z.infer<typeof AppConfig>;

export const SourcesConfig = z.object({
  greenhouse: z.object({ boards: z.array(z.string()) }).default({ boards: [] }),
  lever: z.object({ companies: z.array(z.string()) }).default({ companies: [] }),
  remotive: z
    .object({ categories: z.array(z.string()), searches: z.array(z.string()) })
    .default({ categories: [], searches: [] }),
});
export type SourcesConfig = z.infer<typeof SourcesConfig>;

function readJson(path: string): unknown {
  if (!existsSync(path)) throw new Error(`Arquivo não encontrado: ${path}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Modo inválido/ausente cai sempre em SUGGEST_ONLY (regra inegociável). */
export function loadAppConfig(path = 'config/jobpilot.json'): AppConfig {
  const parsed = AppConfig.safeParse(readJson(path));
  if (!parsed.success) throw new Error(`config inválida (${path}): ${parsed.error.message}`);
  return parsed.data;
}

export function loadSources(path = 'config/sources.json'): SourcesConfig {
  return SourcesConfig.parse(readJson(path));
}

export const Approvals = z.object({
  autoApplyPlatforms: z.array(z.string()).default([]),
  autoApplyCompanies: z.array(z.string()).default([]),
});
export type Approvals = z.infer<typeof Approvals>;

/** Qualquer erro/ausência => allowlist vazia (nada é auto-aplicado). */
export function loadApprovals(path = 'config/approvals.json'): Approvals {
  try {
    return Approvals.parse(readJson(path));
  } catch {
    return { autoApplyPlatforms: [], autoApplyCompanies: [] };
  }
}

export function findPlaceholders(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') return /\[PREENCHER/i.test(value) ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findPlaceholders(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => findPlaceholders(v, `${path}.${k}`));
  }
  return [];
}

export function loadProfile(path = 'data/profile.json'): CandidateProfile {
  const raw = readJson(path);
  const left = findPlaceholders(raw);
  if (left.length) throw new Error(`profile com [PREENCHER] em: ${left.join(', ')}`);
  const parsed = CandidateProfile.safeParse(raw);
  if (!parsed.success) throw new Error(`profile inválido (${path}): ${parsed.error.message}`);
  return parsed.data;
}
