import type { Logger } from 'pino';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { LlmClient } from '../tailoring/llm-client';
import { tailorJob } from '../tailoring/tailor';
import type { Tracker } from '../tracker/db';

/**
 * SCORED -> TAILORED -> QUEUED_REVIEW. Reprovação na trava => FAILED (nada é salvo).
 * Nunca envia candidatura: a aprovação é humana (Fase 4).
 */
export async function tailorScored(deps: {
  tracker: Tracker;
  profile: CandidateProfile;
  llm: LlmClient;
  logger: Logger;
  limit?: number;
  pdf?: boolean;
  outRoot?: string;
}) {
  const { tracker, profile, llm, logger } = deps;
  const rows = tracker.list(['SCORED']).slice(0, deps.limit ?? 10);
  const summary = { queued: 0, failed: 0 };
  for (const row of rows) {
    const log = logger.child({ jobId: row.id, stage: 'tailor' });
    const r = await tailorJob({ job: row.posting, profile, llm, pdf: deps.pdf, outRoot: deps.outRoot });
    if (r.ok) {
      tracker.transition(row.id, 'TAILORED', { reason: r.outDir });
      tracker.transition(row.id, 'QUEUED_REVIEW', { reason: 'aguardando revisão humana' });
      summary.queued++;
      log.info({ outDir: r.outDir, warnings: r.warnings }, 'documentos gerados');
    } else {
      const reasons = [...r.guard.resume.violations, ...r.guard.cover.violations];
      tracker.transition(row.id, 'FAILED', { reason: `trava anti-alucinação: ${reasons.join('; ').slice(0, 500)}` });
      summary.failed++;
      log.warn({ reasons }, 'documentos rejeitados pela trava');
    }
  }
  return summary;
}
