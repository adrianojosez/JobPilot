import { createHash } from 'node:crypto';
import { normalizeKey } from '../core/text';
import type { JobPosting } from '../schemas/job-posting';

const TRACKING = /^(utm_|gh_|ref$|source$|lever-|fbclid$|gclid$)/i;

export function normalizeUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  const path = u.pathname.replace(/\/+$/, '') || '/';
  return `${u.hostname}${path}${u.search}`;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);

export const urlKey = (url: string) => sha(`u:${normalizeUrl(url)}`);

const TITLE_NOISE = /\b(remote|remoto|brazil|brasil|latam|worldwide|m\/f|f\/m|h\/m)\b/g;

export function contentKey(company: string, title: string, location?: string): string {
  const t = normalizeKey(title).replace(TITLE_NOISE, '').replace(/\s+/g, ' ').trim();
  return sha(`c:${normalizeKey(company)}|${t}|${normalizeKey(location ?? '')}`);
}

export interface DedupeResult {
  unique: JobPosting[];
  duplicates: { job: JobPosting; reason: 'url' | 'content' }[];
}

/**
 * Remove duplicatas dentro do lote e contra chaves já vistas (banco).
 * A primeira ocorrência vence.
 */
export function dedupe(
  jobs: JobPosting[],
  seen: { urlKeys?: Set<string>; contentKeys?: Set<string> } = {},
): DedupeResult {
  const urls = new Set(seen.urlKeys);
  const contents = new Set(seen.contentKeys);
  const unique: JobPosting[] = [];
  const duplicates: DedupeResult['duplicates'] = [];
  for (const job of jobs) {
    if (urls.has(job.dedupeKey)) duplicates.push({ job, reason: 'url' });
    else if (contents.has(job.contentKey)) duplicates.push({ job, reason: 'content' });
    else {
      urls.add(job.dedupeKey);
      contents.add(job.contentKey);
      unique.push(job);
    }
  }
  return { unique, duplicates };
}
