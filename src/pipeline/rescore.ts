import type { AppConfig } from '../core/config';
import type { ScoreBreakdown } from '../schemas/application-record';
import type { CandidateProfile } from '../schemas/candidate-profile';
import { applyFilters } from '../scoring/filters';
import { scoreJob } from '../scoring/scorer';
import type { Tracker } from '../tracker/db';

export interface RescoreChange {
  id: string;
  company: string;
  title: string;
  location?: string;
  workMode: string;
  kind: 'ENTROU' | 'SAIU' | 'SUBIU' | 'DESCEU';
  from: number | null;
  to: number | null;
  reason?: string;
}

/**
 * Reavalia vagas SCORED e as que foram descartadas PELO PIPELINE (filtro ou score baixo)
 * com as regras/perfil atuais. Nunca mexe em vagas além de SCORED/SKIPPED nem reabre
 * vagas puladas manualmente no dashboard (essas não têm `eliminatedBy` nem score baixo).
 */
export function rescore(deps: {
  tracker: Tracker;
  profile: CandidateProfile;
  config: AppConfig;
  apply: boolean;
  now?: Date;
}): { changes: RescoreChange[]; evaluated: number } {
  const { tracker, profile, config, apply } = deps;
  const now = deps.now ?? new Date();
  const changes: RescoreChange[] = [];
  const rows = tracker.list(['SCORED', 'SKIPPED']);
  let evaluated = 0;

  for (const row of rows) {
    const pipelineSkipped =
      row.status === 'SKIPPED' && ((row.eliminatedBy?.length ?? 0) > 0 || (row.score !== null && row.score < config.minScore));
    if (row.status === 'SKIPPED' && !pipelineSkipped) continue;
    evaluated++;
    const job = row.posting;
    const eliminatedBy = applyFilters(job, profile);
    let score: ScoreBreakdown | undefined;
    let pass = eliminatedBy.length === 0;
    if (pass) {
      score = scoreJob(job, profile, config, now);
      pass = score.score >= config.minScore;
    }
    const base = { id: row.id, company: job.company, title: job.title, location: job.location, workMode: job.workMode };

    if (row.status === 'SKIPPED' && pass && score) {
      changes.push({ ...base, kind: 'ENTROU', from: row.score, to: score.score });
      if (apply) {
        tracker.transition(row.id, 'NEW', { reason: 'reavaliada com regras atualizadas', now });
        tracker.transition(row.id, 'SCORED', { score, reason: 'reavaliada com regras atualizadas', now });
      }
    } else if (row.status === 'SCORED' && !pass) {
      const reason = eliminatedBy.join('; ') || `score ${score?.score} < ${config.minScore}`;
      changes.push({ ...base, kind: 'SAIU', from: row.score, to: score?.score ?? null, reason });
      if (apply) tracker.transition(row.id, 'SKIPPED', { reason: `reavaliada: ${reason}`, eliminatedBy, score, now });
    } else if (row.status === 'SCORED' && pass && score && score.score !== row.score) {
      changes.push({ ...base, kind: score.score > (row.score ?? 0) ? 'SUBIU' : 'DESCEU', from: row.score, to: score.score });
      if (apply) tracker.updateScore(row.id, score, 'reavaliada com regras atualizadas', now);
    }
  }
  return { changes, evaluated };
}
