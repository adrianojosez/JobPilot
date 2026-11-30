import { canonicalTech } from '../core/tech';
import { locationMatchesCity, normalizeKey } from '../core/text';
import type { CandidateProfile, Money } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';

type Prefs = CandidateProfile['preferences'];

const includesAny = (haystack: string, needles: string[]) => {
  const h = normalizeKey(haystack);
  return needles.some((n) => n.trim() && h.includes(normalizeKey(n)));
};

export const titleMatches = (job: JobPosting, prefs: Prefs) =>
  includesAny(job.title, prefs.targetTitleKeywords);

/** Local remoto sem região (só "Remote") conta como elegível. */
export function remoteRegionEligible(location: string | undefined, prefs: Prefs): boolean | 'unknown' {
  if (!location) return 'unknown';
  const stripped = normalizeKey(location).replace(/\b(remote|remoto|home office|work from home|anywhere)\b/g, '').trim();
  if (!stripped) return true;
  // Remoto sediado numa cidade brasileira aceita (ex.: "São Paulo, SP") também é elegível.
  return (
    includesAny(location, [...prefs.remoteRegionsOk, 'worldwide', 'anywhere', 'global']) ||
    locationMatchesCity(location, prefs.onsiteLocations)
  );
}

export function onsiteLocationOk(job: JobPosting, prefs: Prefs): boolean {
  return locationMatchesCity(job.location, prefs.onsiteLocations);
}

/** Compara a vaga com o mínimo do perfil. `undefined` = não comparável (moeda/dados ausentes). */
export function meetsMinSalary(job: JobPosting, minimums: Money[]): boolean | undefined {
  if (!job.salary) return undefined;
  const top = job.salary.max ?? job.salary.min;
  if (top === undefined) return undefined;
  const applicable = minimums.filter(
    (m) =>
      m.currency.toUpperCase() === job.salary!.currency.toUpperCase() &&
      (!m.employmentType || m.employmentType === job.employmentType || job.employmentType === 'unknown') &&
      m.period !== 'hour' &&
      job.salary!.period !== 'hour',
  );
  if (!applicable.length) return undefined;
  const monthly = job.salary.period === 'year' ? top / 12 : top;
  return applicable.some((m) => monthly >= (m.period === 'year' ? m.amount / 12 : m.amount));
}

/** Filtros eliminatórios. Retorna os motivos de descarte (vazio = passou). */
export function applyFilters(job: JobPosting, profile: CandidateProfile): string[] {
  const p = profile.preferences;
  const reasons: string[] = [];

  if (includesAny(job.company, p.blockedCompanies)) reasons.push('empresa bloqueada');

  if (!titleMatches(job, p)) reasons.push('cargo fora do foco');

  if (job.seniority !== 'unknown' && !p.targetSeniorities.includes(job.seniority)) {
    reasons.push(`senioridade fora do alvo (${job.seniority})`);
  }

  if (job.employmentType !== 'unknown' && !p.employmentTypes.includes(job.employmentType)) {
    reasons.push(`regime não aceito (${job.employmentType})`);
  }

  if (job.workMode !== 'unknown' && !p.workModes.includes(job.workMode)) {
    reasons.push(`modalidade não aceita (${job.workMode})`);
  } else if ((job.workMode === 'hybrid' || job.workMode === 'onsite') && !onsiteLocationOk(job, p)) {
    reasons.push(`${job.workMode} fora das localidades aceitas`);
  } else if (job.workMode === 'remote' && remoteRegionEligible(job.location, p) === false) {
    reasons.push(`região não elegível (${job.location})`);
  }

  const blocked = new Set(p.blockedStack.map(canonicalTech));
  const hit = job.techStack.filter((t) => blocked.has(t));
  if (hit.length) reasons.push(`stack bloqueada (${hit.join(', ')})`);

  const must = p.mustHaveAnyStack.map(canonicalTech);
  if (must.length && !job.techStack.some((t) => must.includes(t))) {
    reasons.push('nenhuma tecnologia obrigatória citada');
  }

  if (meetsMinSalary(job, p.minSalary) === false) reasons.push('salário abaixo do mínimo');

  return reasons;
}
