import { z } from 'zod';

export const WorkMode = z.enum(['remote', 'hybrid', 'onsite', 'unknown']);
export const EmploymentType = z.enum([
  'CLT',
  'PJ',
  'international_contract',
  'internship',
  'other',
  'unknown',
]);
export const Seniority = z.enum(['intern', 'junior', 'mid', 'senior', 'lead', 'unknown']);
export const JobSource = z.enum([
  'greenhouse',
  'lever',
  'remotive',
  'gupy',
  'linkedin',
  'wellfound',
  'rss',
  'other',
]);

export const JobPosting = z.object({
  id: z.string(),
  /** hash da URL normalizada */
  dedupeKey: z.string(),
  /** hash de empresa+cargo+local normalizados (dedupe entre fontes) */
  contentKey: z.string(),
  source: JobSource,
  sourceJobId: z.string().optional(),
  url: z.string().url(),
  applyUrl: z.string().url().optional(),
  title: z.string(),
  company: z.string(),
  location: z.string().optional(),
  workMode: WorkMode,
  employmentType: EmploymentType,
  seniority: Seniority,
  salary: z
    .object({
      min: z.number().optional(),
      max: z.number().optional(),
      currency: z.string(),
      period: z.enum(['month', 'year', 'hour']),
    })
    .optional(),
  descriptionText: z.string(),
  techStack: z.array(z.string()),
  language: z.enum(['pt-BR', 'en', 'unknown']),
  postedAt: z.string().optional(),
  fetchedAt: z.string(),
});
export type JobPosting = z.infer<typeof JobPosting>;
export type WorkMode = z.infer<typeof WorkMode>;
export type EmploymentType = z.infer<typeof EmploymentType>;
export type Seniority = z.infer<typeof Seniority>;
export type JobSource = z.infer<typeof JobSource>;

/** Saída de um conector; `normalizeJob` deriva id, hashes, tech, idioma e senioridade. */
export type RawJob = Omit<
  JobPosting,
  'id' | 'dedupeKey' | 'contentKey' | 'techStack' | 'language' | 'seniority' | 'fetchedAt'
>;
