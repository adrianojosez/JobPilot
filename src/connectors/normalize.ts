import { randomUUID } from 'node:crypto';
import { detectLanguage } from '../core/text';
import { extractTech } from '../core/tech';
import { contentKey, urlKey } from '../scoring/dedupe';
import type { EmploymentType, JobPosting, RawJob, Seniority, WorkMode } from '../schemas/job-posting';

export function inferSeniority(title: string): Seniority {
  const t = title.toLowerCase();
  if (/\b(intern|estagi[aá]rio|estagio|trainee)\b/.test(t)) return 'intern';
  if (/\b(junior|júnior|jr\.?|entry[\s-]level)\b/.test(t)) return 'junior';
  if (/\b(lead|staff|principal|head|architect|arquiteto|tech lead|l[ií]der)\b/.test(t)) return 'lead';
  if (/\b(senior|sênior|sr\.?)\b/.test(t)) return 'senior';
  if (/\b(pleno|mid|middle|intermediate|ii)\b/.test(t)) return 'mid';
  return 'unknown';
}

export function inferWorkMode(...texts: (string | undefined)[]): WorkMode {
  const t = texts.filter(Boolean).join(' ').toLowerCase();
  if (/\b(remote|remoto|anywhere|work from home|home office)\b/.test(t)) return 'remote';
  if (/\b(hybrid|h[ií]brido)\b/.test(t)) return 'hybrid';
  if (/\b(on-?site|presencial|in[\s-]office)\b/.test(t)) return 'onsite';
  return 'unknown';
}

export function inferEmploymentType(text: string): EmploymentType {
  const t = text.toLowerCase();
  if (/\b(pj|pessoa jur[ií]dica)\b/.test(t)) return 'PJ';
  if (/\bclt\b/.test(t)) return 'CLT';
  if (/\b(contractor|b2b|independent contractor|freelance)\b/.test(t)) return 'international_contract';
  if (/\b(intern(ship)?|est[aá]gio)\b/.test(t)) return 'internship';
  return 'unknown';
}

/** Deriva id, chaves de dedupe, tech, idioma e senioridade a partir de um RawJob. */
export function normalizeJob(raw: RawJob, now: Date = new Date()): JobPosting {
  return {
    ...raw,
    id: randomUUID(),
    dedupeKey: urlKey(raw.url),
    contentKey: contentKey(raw.company, raw.title, raw.location),
    techStack: extractTech(`${raw.title}\n${raw.descriptionText}`),
    language: detectLanguage(raw.descriptionText),
    seniority: inferSeniority(raw.title),
    fetchedAt: now.toISOString(),
  };
}
