import type { Approvals } from '../core/config';
import type { Mode } from '../schemas/application-record';
import type { JobPosting } from '../schemas/job-posting';
import { normalizeKey } from '../core/text';

export interface SubmitDecision {
  canSubmit: boolean;
  reason: string;
  approvedBy?: 'user' | 'allowlist';
}

/**
 * Trava de segurança central. Envio final só se:
 *  - modo == AUTO_APPLY (vindo do config; qualquer outra coisa => SUGGEST_ONLY),
 *  - a plataforma OU a empresa estão na allowlist de config/approvals.json,
 *  - e um humano aprovou esta vaga (clique no dashboard).
 * Em qualquer outro caso: preencher e parar antes do botão final.
 */
export function decideSubmit(input: {
  mode: Mode;
  approvals: Approvals;
  job: JobPosting;
  humanApproved: boolean;
}): SubmitDecision {
  const { mode, approvals, job, humanApproved } = input;
  if (mode !== 'AUTO_APPLY') return { canSubmit: false, reason: 'modo SUGGEST_ONLY: parar antes do envio' };
  if (!humanApproved) return { canSubmit: false, reason: 'vaga sem aprovação humana' };
  const platformOk = approvals.autoApplyPlatforms.map(normalizeKey).includes(normalizeKey(job.source));
  const companyOk = approvals.autoApplyCompanies.map(normalizeKey).includes(normalizeKey(job.company));
  if (!platformOk && !companyOk) {
    return { canSubmit: false, reason: 'plataforma/empresa fora de config/approvals.json' };
  }
  return { canSubmit: true, reason: 'AUTO_APPLY com allowlist e aprovação humana', approvedBy: 'user' };
}
