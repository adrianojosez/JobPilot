import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import { chromium } from 'playwright';
import type { Approvals } from '../core/config';
import type { Mode } from '../schemas/application-record';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { ScreeningAnswer } from '../tailoring/schemas';
import type { Tracker } from '../tracker/db';
import { pickAdapter } from './adapters';
import { decideSubmit } from './policy';
import type { Applicant, Blocker, BrowserLauncher, Notifier } from './types';

export type ApplyOutcome =
  | 'REFUSED' // vaga fora de QUEUED_REVIEW (idempotência) ou inexistente
  | 'PAUSED' // bloqueio: CAPTCHA/login/NEEDS_HUMAN/manual
  | 'FILLED_AWAITING_HUMAN' // preenchido; humano envia
  | 'SUBMITTED' // AUTO_APPLY autorizado e confirmado
  | 'SUBMIT_UNCONFIRMED' // enviado mas sem confirmação: humano confere
  | 'FAILED';

export interface ApplyResult {
  outcome: ApplyOutcome;
  blockers: Blocker[];
  filled: string[];
  reason: string;
  adapter?: string;
}

export const playwrightLauncher: BrowserLauncher = {
  async launch({ headless }) {
    const browser = await chromium.launch({ headless });
    const context = await browser.newContext();
    const page = await context.newPage();
    return { page, close: () => browser.close() };
  },
};

export const consoleNotifier = (logger: Logger): Notifier => ({
  notify(level, jobId, message) {
    logger[level]({ jobId, stage: 'executor', notify: true }, message);
  },
});

export function applicantFromProfile(p: CandidateProfile): Applicant {
  // Defesa em profundidade: placeholders nunca são enviados a formulários reais.
  const clean = (v?: string) => (v && !/\[PREENCHER/i.test(v) ? v : undefined);
  const parts = p.basics.fullName.trim().split(/\s+/);
  return {
    firstName: parts[0] ?? '',
    lastName: parts.slice(1).join(' '),
    fullName: p.basics.fullName,
    email: clean(p.basics.email),
    phone: clean(p.basics.phone),
    linkedin: clean(p.basics.links.linkedin),
    github: clean(p.basics.links.github),
    website: clean(p.basics.links.portfolio),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RunnerDeps {
  tracker: Tracker;
  profile: CandidateProfile;
  mode: Mode;
  approvals: Approvals;
  logger: Logger;
  notifier: Notifier;
  launcher?: BrowserLauncher;
  outRoot?: string;
  /** headless só em testes/CI; o fluxo real é headed para o humano concluir */
  headless?: boolean;
  humanPause?: [number, number];
}

/**
 * Candidatura assistida de UMA vaga aprovada por humano.
 * Estados: só age em QUEUED_REVIEW. Só vira APPLIED se a política autorizar
 * o envio E a página confirmar; caso contrário preenche e para.
 */
export async function applyToJob(jobId: string, deps: RunnerDeps): Promise<ApplyResult> {
  const { tracker, profile, logger, notifier } = deps;
  const runId = randomUUID();
  const log = logger.child({ jobId, runId, stage: 'executor' });
  const row = tracker.get(jobId);
  const result = (r: Partial<ApplyResult> & Pick<ApplyResult, 'outcome' | 'reason'>): ApplyResult => ({
    blockers: [],
    filled: [],
    ...r,
  });

  if (!row) return result({ outcome: 'REFUSED', reason: 'vaga inexistente' });
  if (row.status !== 'QUEUED_REVIEW') {
    log.warn({ status: row.status }, 'candidatura recusada: estado inválido');
    return result({ outcome: 'REFUSED', reason: `estado ${row.status} (só QUEUED_REVIEW pode candidatar)` });
  }

  const job = row.posting;
  const adapter = pickAdapter(job);
  const decision = decideSubmit({ mode: deps.mode, approvals: deps.approvals, job, humanApproved: true });
  tracker.note(jobId, `executor: adaptador=${adapter.id}; envio ${decision.canSubmit ? 'permitido' : 'bloqueado'} (${decision.reason})`, { runId });

  const dir = join(deps.outRoot ?? 'output', jobId);
  const pdf = join(dir, 'resume.pdf');
  const answersPath = join(dir, 'answers.json');
  const answers: ScreeningAnswer[] = existsSync(answersPath)
    ? (JSON.parse(readFileSync(answersPath, 'utf8')) as ScreeningAnswer[])
    : [];

  const [lo, hi] = deps.humanPause ?? [400, 1200];
  const pause = async () => {
    if (hi > 0) await sleep(lo + Math.random() * (hi - lo));
  };
  const headless = deps.headless ?? false;
  const session = await (deps.launcher ?? playwrightLauncher).launch({ headless });
  const closeIfHeadless = async () => {
    if (headless) await session.close();
  };

  try {
    await session.page.goto(adapter.formUrl(job), { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const { filled, blockers } = await adapter.fill(session.page, {
      job,
      applicant: applicantFromProfile(profile),
      resumePdfPath: existsSync(pdf) ? pdf : undefined,
      answers,
      pause,
    });
    log.info({ adapter: adapter.id, filled, blockers }, 'formulário processado');

    if (blockers.length) {
      const msg = blockers.map((b) => `${b.kind}: ${b.detail}`).join(' | ');
      tracker.note(jobId, `PAUSADO — ${msg}`, { runId });
      notifier.notify('warn', jobId, `${job.company} — ${job.title}: ação humana necessária. ${msg}`);
      await closeIfHeadless();
      return result({ outcome: 'PAUSED', blockers, filled, reason: msg, adapter: adapter.id });
    }

    if (!decision.canSubmit) {
      tracker.note(jobId, `preenchido (${filled.join(', ')}); aguardando envio humano`, { runId });
      notifier.notify('info', jobId, `${job.company} — ${job.title}: formulário preenchido. Revise e clique em enviar; depois marque como aplicada.`);
      await closeIfHeadless();
      return result({ outcome: 'FILLED_AWAITING_HUMAN', filled, reason: decision.reason, adapter: adapter.id });
    }

    // Reconfere o estado imediatamente antes do envio (idempotência).
    if (tracker.get(jobId)?.status !== 'QUEUED_REVIEW') {
      await closeIfHeadless();
      return result({ outcome: 'REFUSED', reason: 'estado mudou antes do envio', filled, adapter: adapter.id });
    }
    await adapter.submit(session.page);
    if (await adapter.confirmed(session.page)) {
      tracker.transition(jobId, 'APPLIED', { runId, reason: `enviado via ${adapter.id} (${decision.reason})` });
      notifier.notify('info', jobId, `${job.company} — ${job.title}: candidatura enviada.`);
      await closeIfHeadless();
      return result({ outcome: 'SUBMITTED', filled, reason: decision.reason, adapter: adapter.id });
    }
    tracker.note(jobId, 'envio sem confirmação: confira manualmente antes de reenviar', { runId });
    notifier.notify('warn', jobId, `${job.company} — ${job.title}: envio sem confirmação. Verifique no site.`);
    await closeIfHeadless();
    return result({ outcome: 'SUBMIT_UNCONFIRMED', filled, reason: 'sem confirmação', adapter: adapter.id });
  } catch (err) {
    const reason = String(err).slice(0, 300);
    log.error({ err: reason }, 'executor falhou');
    tracker.transition(jobId, 'FAILED', { runId, reason: `executor: ${reason}` });
    notifier.notify('warn', jobId, `${job.company} — ${job.title}: falha no executor (${reason}).`);
    await session.close().catch(() => undefined);
    return result({ outcome: 'FAILED', reason, adapter: adapter.id });
  }
}
