import { canonicalTech, extractTech } from '../core/tech';
import type { CandidateProfile } from '../schemas/candidate-profile';
import type { CoverLetter, TailoredResume } from './schemas';

/**
 * TRAVA ANTI-ALUCINAÇÃO.
 * Toda frase gerada precisa citar ids do perfil; números, tecnologias e
 * afirmações sensíveis (idioma, certificação, liderança...) só passam se
 * aparecerem nas fontes citadas. Qualquer violação rejeita o documento.
 */

interface Source {
  text: string;
  tech: string[];
}

/** Idiomas não têm id no perfil: o id é derivado da posição. */
export const languageId = (index: number) => `lang-${index + 1}`;

export function buildSourceIndex(profile: CandidateProfile): Map<string, Source> {
  const m = new Map<string, Source>();
  const add = (id: string, text: string, tech: string[] = []) => m.set(id, { text, tech });
  for (const f of profile.basics.summaryFacts) add(f.id, f.text);
  for (const e of profile.experience) {
    add(e.id, `${e.title} ${e.company} ${e.start ?? ''} ${e.end ?? ''}`, e.tech);
    for (const b of e.bullets) add(b.id, b.text, b.tech);
  }
  for (const e of profile.education) add(e.id, `${e.degree} ${e.institution} ${(e.notes ?? []).join(' ')} ${e.start ?? ''} ${e.end ?? ''}`);
  for (const c of profile.certifications) add(c.id, `${c.name} ${c.issuer ?? ''} ${c.year ?? ''}`);
  for (const p of profile.projects) add(p.id, `${p.name} ${p.description}`, p.tech);
  const LANG_EN: Record<string, string> = { Inglês: 'English', Português: 'Portuguese', Espanhol: 'Spanish' };
  profile.languages.forEach((l, i) => add(languageId(i), `${l.name} ${LANG_EN[l.name] ?? ''} ${l.level ?? ''}`));
  for (const s of profile.skills) add(s.id, `${s.name} ${s.aliases.join(' ')}`, [s.name, ...s.aliases]);
  return m;
}

const NUMBER = /(?<![A-Za-z\d.#])\d+(?:[.,]\d+)?(?![A-Za-z\d])/g;
const NUMBER_WORDS = /\b(um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|one|two|three|four|five|six|seven|eight|nine|ten)\s+(anos?|years?|meses|months?)\b/i;
const PERCENT = /%/;
/** Afirmações que exigem suporte literal nas fontes citadas. */
const SENSITIVE = [
  /\b(fluent|fluente|bilingue|bil[ií]ngue|bilingual|native speaker)\b/i,
  /\b(ingl[eê]s|english|espanhol|spanish)\b/i,
  /\b(certified|certificad[oa]|certification|certifica[cç][aã]o)\b/i,
  /\b(mestrado|master'?s|mba|phd|doutorado)\b/i,
  /\b(led|lead|liderou|lideran[cç]a|liderando|managed|gerenciou|mentored|mentorou|head of)\b/i,
  /\b(milh[oõ]es|millions?|thousands?|milhares)\b/i,
  // residência / mudança / disponibilidade de local: só passa se a fonte citada afirmar literalmente
  /\b(moro|resido|residente|reside|mora em|based in|living in|live in|lives in|located in|relocat\w*|mudan[cç]a|me mudar|dispon[ií]vel para (mudan|trabalho presencial|atuar presencial))/i,
];

export interface GuardItem {
  where: string;
  text: string;
  sourceIds: string[];
}

export interface GuardReport {
  passed: boolean;
  violations: string[];
}

export function guardItems(items: GuardItem[], profile: CandidateProfile): GuardReport {
  const index = buildSourceIndex(profile);
  const violations: string[] = [];

  for (const { where, text, sourceIds } of items) {
    if (/\[PREENCHER/i.test(text)) violations.push(`${where}: placeholder no texto`);
    if (!sourceIds.length) {
      violations.push(`${where}: sem sourceIds`);
      continue;
    }
    const unknown = sourceIds.filter((id) => !index.has(id));
    if (unknown.length) {
      violations.push(`${where}: sourceIds inexistentes (${unknown.join(', ')})`);
      continue;
    }
    const sources = sourceIds.map((id) => index.get(id)!);
    const corpus = sources.map((s) => s.text).join(' \n ');
    const corpusLower = corpus.toLowerCase();

    const corpusNumbers = new Set(corpus.match(NUMBER) ?? []);
    for (const n of text.match(NUMBER) ?? []) {
      if (!corpusNumbers.has(n)) violations.push(`${where}: número "${n}" não está nas fontes citadas`);
    }
    if (PERCENT.test(text) && !PERCENT.test(corpus)) violations.push(`${where}: percentual não sustentado`);
    const nw = text.match(NUMBER_WORDS);
    if (nw && !NUMBER_WORDS.test(corpus)) violations.push(`${where}: duração "${nw[0]}" não sustentada`);

    const allowedTech = new Set([
      ...extractTech(corpus),
      ...sources.flatMap((s) => s.tech.map(canonicalTech)),
    ]);
    for (const t of extractTech(text)) {
      if (!allowedTech.has(t)) violations.push(`${where}: tecnologia "${t}" não está nas fontes citadas`);
    }

    for (const re of SENSITIVE) {
      const hit = text.match(re);
      if (hit && !re.test(corpusLower)) violations.push(`${where}: afirmação "${hit[0]}" não sustentada`);
    }
  }
  return { passed: violations.length === 0, violations };
}

export function guardResume(resume: TailoredResume, profile: CandidateProfile): GuardReport {
  const items: GuardItem[] = [];
  resume.summary.forEach((c, i) => items.push({ where: `summary[${i}]`, ...c }));
  const expIds = new Set(profile.experience.map((e) => e.id));
  const structural: string[] = [];
  for (const e of resume.experience) {
    if (!expIds.has(e.id)) structural.push(`experience: id inexistente (${e.id})`);
    e.bullets.forEach((b, i) => items.push({ where: `experience[${e.id}].bullets[${i}]`, ...b }));
  }
  const skillIds = new Set(profile.skills.map((s) => s.id));
  for (const s of resume.skills) if (!skillIds.has(s)) structural.push(`skills: id inexistente (${s})`);
  const projIds = new Set(profile.projects.map((p) => p.id));
  for (const p of resume.projects) {
    if (!projIds.has(p.id)) structural.push(`projects: id inexistente (${p.id})`);
    items.push({ where: `projects[${p.id}]`, text: p.text, sourceIds: p.sourceIds });
  }
  const r = guardItems(items, profile);
  const violations = [...structural, ...r.violations];
  return { passed: violations.length === 0, violations };
}

export function guardCoverLetter(letter: CoverLetter, profile: CandidateProfile): GuardReport {
  const items: GuardItem[] = [
    { where: 'recruiterMessage', ...letter.recruiterMessage },
    ...letter.paragraphs.map((p, i) => ({ where: `paragraphs[${i}]`, ...p })),
  ];
  return guardItems(items, profile);
}
