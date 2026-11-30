import type { Logger } from 'pino';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { LlmClient } from '../tailoring/llm-client';
import { tailorJob } from '../tailoring/tailor';
import type { Tracker } from '../tracker/db';

/** Erros de infraestrutura do LLM (≠ reprovação da trava anti-alucinação). */
export const isInfraFailure = (violations: string[]) =>
  violations.length > 0 &&
  violations.every(
    (v) =>
      v.startsWith('erro ao gerar/parsear') &&
      /ApiError|_API_KEY|"code":\s*(401|403|404|429|500|503|504)|fetch failed|ECONN|ETIMEDOUT/i.test(v),
  );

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
  const summary = { queued: 0, failed: 0, deferred: 0 };
  for (const row of rows) {
    const log = logger.child({ jobId: row.id, stage: 'tailor' });
    const r = await tailorJob({ job: row.posting, profile, llm, pdf: deps.pdf, outRoot: deps.outRoot });
    if (r.ok) {
      tracker.transition(row.id, 'TAILORED', { reason: r.outDir });
      tracker.transition(row.id, 'QUEUED_REVIEW', { reason: 'aguardando revisão humana' });
      summary.queued++;
      log.info({ outDir: r.outDir, warnings: r.warnings }, 'documentos gerados');
    } else if (isInfraFailure([...r.guard.resume.violations, ...r.guard.cover.violations])) {
      // Falha do provedor de LLM (modelo indisponível, 429/503, chave): NÃO é culpa da vaga.
      // Mantém SCORED para tentar de novo e interrompe o lote para não gastar cota à toa.
      const why = [...r.guard.resume.violations, ...r.guard.cover.violations][0] ?? 'erro do provedor';
      tracker.note(row.id, `tailoring adiado (LLM indisponível): ${why.slice(0, 300)}`);
      summary.deferred++;
      log.warn({ why }, 'LLM indisponível: lote interrompido, vaga segue em SCORED');
      break;
    } else {
      const reasons = [...r.guard.resume.violations, ...r.guard.cover.violations];
      tracker.transition(row.id, 'FAILED', { reason: `trava anti-alucinação: ${reasons.join('; ').slice(0, 500)}` });
      summary.failed++;
      log.warn({ reasons }, 'documentos rejeitados pela trava');
    }
  }
  return summary;
}
