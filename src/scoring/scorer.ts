import { canonicalTech } from '../core/tech';
import type { AppConfig } from '../core/config';
import type { ScoreBreakdown } from '../schemas/application-record';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';
import { meetsMinSalary, onsiteLocationOk, remoteRegionEligible, titleMatches } from './filters';

interface Part {
  value: number; // 0..1
  pros?: string[];
  cons?: string[];
}

const NEUTRAL = 0.5;

function stackPart(job: JobPosting, profile: CandidateProfile): Part {
  const p = profile.preferences;
  const primary = new Set(p.primaryStack.map(canonicalTech));
  const nice = new Set(p.niceToHaveStack.map(canonicalTech));
  const known = new Set([
    ...primary,
    ...nice,
    ...profile.skills.flatMap((s) => [s.name, ...s.aliases]).map(canonicalTech),
  ]);
  if (!job.techStack.length) return { value: NEUTRAL, cons: ['vaga não cita tecnologias reconhecíveis'] };

  const weight = (t: string) => (primary.has(t) ? 2 : 1);
  const total = job.techStack.reduce((s, t) => s + weight(t), 0);
  const matched = job.techStack.filter((t) => known.has(t));
  const missing = job.techStack.filter((t) => !known.has(t));
  const got = matched.reduce((s, t) => s + weight(t), 0);
  return {
    value: got / total,
    pros: matched.length ? [`stack em comum: ${matched.join(', ')}`] : [],
    cons: missing.length ? [`tecnologias fora do seu perfil: ${missing.join(', ')}`] : [],
  };
}

/** Preferência ordenada: 1º = 1,0; cada posição seguinte perde 0,15. Fora da lista: remoto 1,0, demais 0,7. */
const modeValue = (mode: string, preferred: string[]) => {
  const i = preferred.indexOf(mode);
  return i >= 0 ? 1 - 0.15 * i : mode === 'remote' ? 1 : 0.7;
};

function workModePart(job: JobPosting, profile: CandidateProfile): Part {
  const p = profile.preferences;
  if (job.workMode === 'remote') {
    const eligible = remoteRegionEligible(job.location, p);
    if (eligible === false) return { value: 0, cons: [`remoto restrito a: ${job.location}`] };
    return { value: modeValue('remote', p.preferredWorkModes), pros: ['100% remoto'], cons: eligible === 'unknown' ? ['região de contratação não informada'] : [] };
  }
  if (job.workMode === 'hybrid' || job.workMode === 'onsite') {
    return onsiteLocationOk(job, p)
      ? {
          value: modeValue(job.workMode, p.preferredWorkModes),
          pros: [`${job.workMode} em localidade aceita (${job.location})${p.preferredWorkModes.includes(job.workMode) ? ' — modalidade preferida' : ''}`],
        }
      : { value: 0, cons: [`${job.workMode} fora das localidades aceitas`] };
  }
  return { value: NEUTRAL, cons: ['modalidade não informada'] };
}

function seniorityPart(job: JobPosting, profile: CandidateProfile): Part {
  if (job.seniority === 'unknown') return { value: NEUTRAL, cons: ['senioridade não informada'] };
  return profile.preferences.targetSeniorities.includes(job.seniority)
    ? { value: 1, pros: [`senioridade compatível (${job.seniority})`] }
    : { value: 0, cons: [`senioridade fora do alvo (${job.seniority})`] };
}

function salaryPart(job: JobPosting, profile: CandidateProfile): Part {
  if (!profile.preferences.minSalary.length) return { value: NEUTRAL };
  const ok = meetsMinSalary(job, profile.preferences.minSalary);
  if (ok === undefined) return { value: NEUTRAL, cons: ['salário não informado/comparável'] };
  return ok ? { value: 1, pros: ['salário acima do mínimo'] } : { value: 0, cons: ['salário abaixo do mínimo'] };
}

function employmentPart(job: JobPosting, profile: CandidateProfile): Part {
  if (job.employmentType === 'unknown') return { value: NEUTRAL, cons: ['regime de contratação não informado'] };
  return profile.preferences.employmentTypes.includes(job.employmentType)
    ? { value: 1, pros: [`regime aceito (${job.employmentType})`] }
    : { value: 0, cons: [`regime não aceito (${job.employmentType})`] };
}

function freshnessPart(job: JobPosting, maxAgeDays: number, now: Date): Part {
  if (!job.postedAt) return { value: NEUTRAL };
  const days = (now.getTime() - new Date(job.postedAt).getTime()) / 86_400_000;
  if (!Number.isFinite(days)) return { value: NEUTRAL };
  if (days > maxAgeDays) return { value: 0, cons: [`publicada há ${Math.round(days)} dias`] };
  return { value: 1 - days / maxAgeDays, pros: days <= 7 ? ['publicada na última semana'] : [] };
}

export function scoreJob(
  job: JobPosting,
  profile: CandidateProfile,
  config: Pick<AppConfig, 'weights' | 'maxJobAgeDays'>,
  now = new Date(),
): ScoreBreakdown {
  const w = config.weights;
  const parts: Record<keyof typeof w, Part> = {
    stack: stackPart(job, profile),
    title: titleMatches(job, profile.preferences)
      ? { value: 1, pros: ['cargo alinhado ao foco'] }
      : { value: 0, cons: ['cargo fora do foco'] },
    workMode: workModePart(job, profile),
    seniority: seniorityPart(job, profile),
    salary: salaryPart(job, profile),
    employment: employmentPart(job, profile),
    freshness: freshnessPart(job, config.maxJobAgeDays, now),
  };
  const sumW = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const components: Record<string, number> = {};
  let total = 0;
  const pros: string[] = [];
  const cons: string[] = [];
  for (const key of Object.keys(w) as (keyof typeof w)[]) {
    const pts = (parts[key].value * w[key] * 100) / sumW;
    components[key] = Math.round(pts * 10) / 10;
    total += pts;
    pros.push(...(parts[key].pros ?? []));
    cons.push(...(parts[key].cons ?? []));
  }
  return { score: Math.max(0, Math.min(100, Math.round(total))), components, pros, cons };
}
