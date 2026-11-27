import { z } from 'zod';
import { htmlToText } from '../../core/text';
import type { JobPosting } from '../../schemas/job-posting';
import type { Connector, ConnectorContext } from '../connector';
import { inferEmploymentType, inferWorkMode, normalizeJob } from '../normalize';

const Posting = z.object({
  id: z.string(),
  text: z.string(),
  hostedUrl: z.string().url(),
  applyUrl: z.string().url().nullish(),
  createdAt: z.number().nullish(),
  workplaceType: z.string().nullish(),
  descriptionPlain: z.string().nullish(),
  description: z.string().nullish(),
  additionalPlain: z.string().nullish(),
  categories: z
    .object({
      location: z.string().nullish(),
      commitment: z.string().nullish(),
      team: z.string().nullish(),
    })
    .nullish(),
  lists: z.array(z.object({ text: z.string(), content: z.string() })).nullish(),
  salaryRange: z
    .object({
      currency: z.string(),
      interval: z.string(),
      min: z.number().nullish(),
      max: z.number().nullish(),
    })
    .nullish(),
});
const Payload = z.array(Posting);

function mapWorkplace(type: string | null | undefined, location?: string, title?: string) {
  switch (type) {
    case 'remote':
      return 'remote' as const;
    case 'hybrid':
      return 'hybrid' as const;
    case 'on-site':
      return 'onsite' as const;
    default:
      return inferWorkMode(location, title);
  }
}

function mapPeriod(interval: string): 'month' | 'year' | 'hour' {
  if (/month/i.test(interval)) return 'month';
  if (/hour/i.test(interval)) return 'hour';
  return 'year';
}

export function parseLever(payload: unknown, company: string, now = new Date()): JobPosting[] {
  return Payload.parse(payload).map((p) => {
    const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join('\n\n');
    const description = [p.descriptionPlain ?? htmlToText(p.description ?? ''), lists, p.additionalPlain ?? '']
      .filter(Boolean)
      .join('\n\n');
    const location = p.categories?.location || undefined;
    const commitment = p.categories?.commitment ?? '';
    return normalizeJob(
      {
        source: 'lever',
        sourceJobId: p.id,
        url: p.hostedUrl,
        applyUrl: p.applyUrl ?? undefined,
        title: p.text,
        company,
        location,
        workMode: mapWorkplace(p.workplaceType, location, p.text),
        employmentType: inferEmploymentType(`${commitment} ${p.text} ${description}`),
        salary: p.salaryRange
          ? {
              min: p.salaryRange.min ?? undefined,
              max: p.salaryRange.max ?? undefined,
              currency: p.salaryRange.currency,
              period: mapPeriod(p.salaryRange.interval),
            }
          : undefined,
        descriptionText: description,
        postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
      },
      now,
    );
  });
}

export class LeverConnector implements Connector {
  readonly source = 'lever' as const;
  constructor(private companies: string[]) {}

  async fetchJobs(ctx: ConnectorContext): Promise<JobPosting[]> {
    const out: JobPosting[] = [];
    for (const company of this.companies) {
      const url = `https://api.lever.co/v0/postings/${encodeURIComponent(company)}?mode=json`;
      try {
        out.push(...parseLever(await ctx.http.getJson(url), company, ctx.now));
      } catch (err) {
        ctx.logger.warn({ source: this.source, company, err: String(err) }, 'empresa falhou');
      }
    }
    return out;
  }
}
