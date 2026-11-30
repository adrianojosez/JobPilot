import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';
import { guardCoverLetter, guardResume } from './guard';
import { extractJson } from './llm-client';
import { manualPrompt } from './prompts';
import { CoverLetter, TailoredResume } from './schemas';
import { pickLanguage, writeArtifacts, type TailorResult } from './tailor';
import type { Tracker } from '../tracker/db';

export const ManualBundle = z.object({ resume: TailoredResume, cover: CoverLetter });

/** Prompt completo para colar no chat do Gemini (sem contato/PII: só fatos com ids). */
export function exportPrompt(job: JobPosting, profile: CandidateProfile): string {
  return manualPrompt(profile, job, pickLanguage(job));
}

export class ImportError extends Error {}

/**
 * Importa o JSON devolvido pelo chat, passa pela MESMA trava anti-alucinação
 * e, se aprovado, grava os documentos e leva a vaga SCORED -> TAILORED -> QUEUED_REVIEW.
 * Reprovado => nada é gravado e o estado da vaga não muda.
 */
export async function importTailored(opts: {
  jobId: string;
  /** conteúdo bruto (aceita cercas ```json e texto em volta) */
  raw: string;
  tracker: Tracker;
  profile: CandidateProfile;
  outRoot?: string;
  pdf?: boolean;
}): Promise<TailorResult> {
  const { jobId, raw, tracker, profile } = opts;
  const row = tracker.get(jobId);
  if (!row) throw new ImportError(`vaga inexistente: ${jobId}`);
  if (row.status !== 'SCORED') {
    throw new ImportError(`só vagas em SCORED aceitam importação (atual: ${row.status})`);
  }
  const job = row.posting;
  const language = pickLanguage(job);

  let bundle;
  try {
    const parsed = ManualBundle.safeParse(extractJson(raw));
    if (!parsed.success) throw new ImportError(`JSON fora do formato {resume, cover}: ${parsed.error.message.slice(0, 300)}`);
    bundle = parsed.data;
  } catch (err) {
    if (err instanceof ImportError) throw err;
    throw new ImportError(`JSON inválido: ${String(err)}`);
  }

  const guard = { resume: guardResume(bundle.resume, profile), cover: guardCoverLetter(bundle.cover, profile) };
  if (!guard.resume.passed || !guard.cover.passed) {
    return {
      ok: false,
      language,
      files: {},
      guard,
      attempts: { resume: 1, cover: 1 },
      warnings: [],
      screening: [],
    };
  }
  const result = await writeArtifacts({
    job,
    profile,
    language,
    resume: bundle.resume,
    cover: bundle.cover,
    guard,
    attempts: { resume: 1, cover: 1 },
    outRoot: opts.outRoot,
    pdf: opts.pdf,
  });
  tracker.transition(jobId, 'TAILORED', { reason: `importado manualmente: ${result.outDir}` });
  tracker.transition(jobId, 'QUEUED_REVIEW', { reason: 'aguardando revisão humana (import manual)' });
  return result;
}

export const readImportFile = (path: string) => readFileSync(path, 'utf8');
