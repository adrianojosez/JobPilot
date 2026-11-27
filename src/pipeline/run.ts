import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Connector, ConnectorContext } from '../connectors/connector';
import type { AppConfig } from '../core/config';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';
import { dedupe } from '../scoring/dedupe';
import { applyFilters } from '../scoring/filters';
import { scoreJob } from '../scoring/scorer';
import type { Tracker } from '../tracker/db';

export interface RunSummary {
  runId: string;
  fetched: number;
  duplicates: number;
  skipped: number;
  scored: number;
  failedSources: number;
}

/** ingest -> dedupe -> filtros -> score. Termina em SCORED ou SKIPPED (tailoring é a Fase 3). */
export async function runPipeline(deps: {
  connectors: Connector[];
  ctx: ConnectorContext;
  profile: CandidateProfile;
  config: AppConfig;
  tracker: Tracker;
  logger: Logger;
}): Promise<RunSummary> {
  const { connectors, ctx, profile, config, tracker, logger } = deps;
  const runId = randomUUID();
  const log = logger.child({ runId });
  const summary: RunSummary = { runId, fetched: 0, duplicates: 0, skipped: 0, scored: 0, failedSources: 0 };

  const fetched: JobPosting[] = [];
  for (const c of connectors) {
    try {
      const jobs = await c.fetchJobs(ctx);
      log.info({ source: c.source, count: jobs.length, stage: 'ingest' }, 'fonte coletada');
      fetched.push(...jobs);
    } catch (err) {
      summary.failedSources++;
      log.error({ source: c.source, err: String(err), stage: 'ingest' }, 'fonte falhou');
    }
  }
  summary.fetched = fetched.length;

  const { unique, duplicates } = dedupe(fetched, tracker.knownKeys());
  summary.duplicates = duplicates.length;

  for (const job of unique) {
    if (!tracker.insertNew(job, runId, ctx.now)) {
      summary.duplicates++;
      continue;
    }
    const jlog = log.child({ jobId: job.id, source: job.source });
    try {
      const eliminatedBy = applyFilters(job, profile);
      if (eliminatedBy.length) {
        tracker.transition(job.id, 'SKIPPED', { runId, eliminatedBy, reason: eliminatedBy.join('; '), now: ctx.now });
        summary.skipped++;
        jlog.info({ stage: 'filter', eliminatedBy }, 'vaga descartada');
        continue;
      }
      const score = scoreJob(job, profile, config, ctx.now);
      if (score.score < config.minScore) {
        tracker.transition(job.id, 'SKIPPED', {
          runId,
          score,
          reason: `score ${score.score} < ${config.minScore}`,
          now: ctx.now,
        });
        summary.skipped++;
        continue;
      }
      tracker.transition(job.id, 'SCORED', { runId, score, now: ctx.now });
      summary.scored++;
      jlog.info({ stage: 'score', score: score.score }, 'vaga pontuada');
    } catch (err) {
      jlog.error({ stage: 'score', err: String(err) }, 'falha ao processar vaga');
      tracker.transition(job.id, 'FAILED', { runId, reason: String(err), now: ctx.now });
    }
  }
  log.info(summary, 'pipeline concluído');
  return summary;
}
