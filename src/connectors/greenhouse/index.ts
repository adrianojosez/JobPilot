import { z } from 'zod';
import { htmlToText } from '../../core/text';
import type { JobPosting } from '../../schemas/job-posting';
import type { Connector, ConnectorContext } from '../connector';
import { inferEmploymentType, inferWorkMode, normalizeJob } from '../normalize';

const Payload = z.object({
  jobs: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      title: z.string(),
      absolute_url: z.string().url(),
      location: z.object({ name: z.string() }).nullish(),
      content: z.string().nullish(),
      updated_at: z.string().nullish(),
      first_published: z.string().nullish(),
    }),
  ),
});

export function parseGreenhouse(
  payload: unknown,
  board: string,
  now = new Date(),
): JobPosting[] {
  const { jobs } = Payload.parse(payload);
  return jobs.map((j) => {
    const description = htmlToText(j.content ?? '');
    const location = j.location?.name || undefined;
    return normalizeJob(
      {
        source: 'greenhouse',
        sourceJobId: String(j.id),
        url: j.absolute_url,
        title: j.title,
        company: board,
        location,
        workMode: inferWorkMode(location, j.title),
        employmentType: inferEmploymentType(`${j.title} ${description}`),
        descriptionText: description,
        postedAt: j.first_published ?? j.updated_at ?? undefined,
      },
      now,
    );
  });
}

export class GreenhouseConnector implements Connector {
  readonly source = 'greenhouse' as const;
  constructor(private boards: string[]) {}

  async fetchJobs(ctx: ConnectorContext): Promise<JobPosting[]> {
    const out: JobPosting[] = [];
    for (const board of this.boards) {
      const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`;
      try {
        out.push(...parseGreenhouse(await ctx.http.getJson(url), board, ctx.now));
      } catch (err) {
        ctx.logger.warn({ source: this.source, board, err: String(err) }, 'board falhou');
      }
    }
    return out;
  }
}
