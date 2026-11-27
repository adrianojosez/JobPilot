import { z } from 'zod';
import { htmlToText } from '../../core/text';
import type { JobPosting } from '../../schemas/job-posting';
import type { Connector, ConnectorContext } from '../connector';
import { inferEmploymentType, normalizeJob } from '../normalize';

const Payload = z.object({
  jobs: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      url: z.string().url(),
      title: z.string(),
      company_name: z.string(),
      job_type: z.string().nullish(),
      publication_date: z.string().nullish(),
      candidate_required_location: z.string().nullish(),
      description: z.string().nullish(),
    }),
  ),
});

export function parseRemotive(payload: unknown, now = new Date()): JobPosting[] {
  return Payload.parse(payload).jobs.map((j) => {
    const description = htmlToText(j.description ?? '');
    const inferred = inferEmploymentType(`${j.title} ${description}`);
    return normalizeJob(
      {
        source: 'remotive',
        sourceJobId: String(j.id),
        url: j.url,
        title: j.title,
        company: j.company_name,
        location: j.candidate_required_location || undefined,
        workMode: 'remote', // Remotive lista apenas vagas remotas
        employmentType:
          inferred !== 'unknown' ? inferred : j.job_type === 'contract' ? 'international_contract' : 'unknown',
        descriptionText: description,
        postedAt: j.publication_date ? new Date(j.publication_date).toISOString() : undefined,
      },
      now,
    );
  });
}

/**
 * A API pública do Remotive pede uso moderado (poucas chamadas por dia) e
 * atribuição/link de volta à vaga original. Por isso: poucas consultas e
 * mantemos `url` apontando para o Remotive.
 */
export class RemotiveConnector implements Connector {
  readonly source = 'remotive' as const;
  constructor(
    private categories: string[],
    private searches: string[],
  ) {}

  async fetchJobs(ctx: ConnectorContext): Promise<JobPosting[]> {
    const queries: string[] = [
      ...this.categories.map((c) => `category=${encodeURIComponent(c)}`),
      ...this.searches.map((s) => `search=${encodeURIComponent(s)}`),
    ];
    const out: JobPosting[] = [];
    for (const q of queries) {
      try {
        out.push(
          ...parseRemotive(await ctx.http.getJson(`https://remotive.com/api/remote-jobs?${q}`), ctx.now),
        );
      } catch (err) {
        ctx.logger.warn({ source: this.source, query: q, err: String(err) }, 'consulta falhou');
      }
    }
    return out;
  }
}
