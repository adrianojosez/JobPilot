import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ZodType } from 'zod';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';
import { guardCoverLetter, guardResume, type GuardReport } from './guard';
import { extractJson, type LlmClient } from './llm-client';
import { coverPrompt, resumePrompt } from './prompts';
import { buildResumeDoc, coverLetterToMarkdown, toHtml, toMarkdown } from './render';
import { htmlToPdf } from './render-pdf';
import { CoverLetter, TailoredResume, type Language, type ScreeningAnswer } from './schemas';
import { answerScreening } from './screening';

export interface TailorResult {
  ok: boolean;
  language: Language;
  outDir?: string;
  files: Record<string, string>;
  guard: { resume: GuardReport; cover: GuardReport };
  attempts: { resume: number; cover: number };
  warnings: string[];
  screening: ScreeningAnswer[];
}

export const pickLanguage = (job: JobPosting): Language => (job.language === 'pt-BR' ? 'pt-BR' : 'en');

/** Gera, valida na trava e tenta de novo (com feedback) até `maxAttempts`. */
async function generateGuarded<T>(opts: {
  llm: LlmClient;
  schema: ZodType<T>;
  prompt: (feedback?: string[]) => { system: string; user: string };
  guard: (value: T) => GuardReport;
  maxAttempts: number;
}): Promise<{ value?: T; report: GuardReport; attempts: number }> {
  let feedback: string[] | undefined;
  let report: GuardReport = { passed: false, violations: ['não executado'] };
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    try {
      const raw = await opts.llm.complete(opts.prompt(feedback));
      const parsed = opts.schema.safeParse(extractJson(raw));
      if (!parsed.success) {
        report = { passed: false, violations: [`JSON fora do schema: ${parsed.error.message.slice(0, 300)}`] };
      } else {
        report = opts.guard(parsed.data);
        if (report.passed) return { value: parsed.data, report, attempts: attempt };
      }
    } catch (err) {
      report = { passed: false, violations: [`erro ao gerar/parsear: ${String(err)}`] };
    }
    feedback = report.violations;
  }
  return { report, attempts: opts.maxAttempts };
}

/**
 * Currículo + carta + triagem para uma vaga. Só grava arquivos se
 * TODOS os documentos passarem pela trava anti-alucinação.
 */
export async function tailorJob(opts: {
  job: JobPosting;
  profile: CandidateProfile;
  llm: LlmClient;
  outRoot?: string;
  pdf?: boolean;
  maxAttempts?: number;
}): Promise<TailorResult> {
  const { job, profile, llm, outRoot = 'output', pdf = true, maxAttempts = 2 } = opts;
  const language = pickLanguage(job);

  const resume = await generateGuarded({
    llm, schema: TailoredResume, maxAttempts,
    prompt: (fb) => resumePrompt(profile, job, language, fb),
    guard: (r) => guardResume(r, profile),
  });
  const cover = await generateGuarded({
    llm, schema: CoverLetter, maxAttempts,
    prompt: (fb) => coverPrompt(profile, job, language, fb),
    guard: (c) => guardCoverLetter(c, profile),
  });

  if (!resume.value || !cover.value) {
    return {
      ok: false,
      language,
      files: {},
      guard: { resume: resume.report, cover: cover.report },
      attempts: { resume: resume.attempts, cover: cover.attempts },
      warnings: [],
      screening: answerScreening(profile, language),
    };
  }
  return writeArtifacts({
    job, profile, language, resume: resume.value, cover: cover.value,
    guard: { resume: resume.report, cover: cover.report },
    attempts: { resume: resume.attempts, cover: cover.attempts },
    outRoot, pdf,
  });
}

/** Grava todos os documentos (só chamar com resume e cover já aprovados pela trava). */
export async function writeArtifacts(opts: {
  job: JobPosting;
  profile: CandidateProfile;
  language: Language;
  resume: TailoredResume;
  cover: CoverLetter;
  guard: { resume: GuardReport; cover: GuardReport };
  attempts: { resume: number; cover: number };
  outRoot?: string;
  pdf?: boolean;
}): Promise<TailorResult> {
  const { job, profile, language, resume, cover, outRoot = 'output', pdf = true } = opts;
  const screening = answerScreening(profile, language);
  const result: TailorResult = {
    ok: true,
    language,
    files: {},
    guard: opts.guard,
    attempts: opts.attempts,
    warnings: [],
    screening,
  };
  const doc = buildResumeDoc(profile, { ...resume, language });
  result.warnings = doc.warnings;
  const dir = join(outRoot, job.id);
  mkdirSync(dir, { recursive: true });
  result.outDir = dir;
  const put = (name: string, content: string) => {
    writeFileSync(join(dir, name), content, 'utf8');
    result.files[name] = join(dir, name);
  };
  put('resume.md', toMarkdown(doc));
  put('cover.md', coverLetterToMarkdown(profile, cover));
  put('recruiter-message.md', cover.recruiterMessage.text + '\n');
  put('answers.json', JSON.stringify(screening, null, 2));
  const html = toHtml(doc, language);
  put('resume.html', html);
  if (pdf) {
    try {
      await htmlToPdf(html, join(dir, 'resume.pdf'));
      result.files['resume.pdf'] = join(dir, 'resume.pdf');
    } catch (err) {
      result.warnings.push(`PDF não gerado (rode "npx playwright install chromium"): ${String(err).slice(0, 120)}`);
    }
  }
  put(
    'audit.json',
    JSON.stringify({ jobId: job.id, language, guard: result.guard, attempts: result.attempts, resume, cover }, null, 2),
  );
  return result;
}
