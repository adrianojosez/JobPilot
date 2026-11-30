import type { CandidateProfile } from '../schemas/candidate-profile';
import type { Language, ScreeningAnswer } from './schemas';

type Field = keyof CandidateProfile['screeningFacts'];

const QUESTIONS: { field: Field; q: Record<Language, string> }[] = [
  { field: 'salaryExpectation', q: { 'pt-BR': 'Qual sua pretensão salarial?', en: 'What are your salary expectations?' } },
  { field: 'noticePeriod', q: { 'pt-BR': 'Qual seu prazo de aviso/início?', en: 'What is your notice period?' } },
  { field: 'workAuthorization', q: { 'pt-BR': 'Possui autorização de trabalho?', en: 'Are you authorized to work?' } },
  { field: 'relocation', q: { 'pt-BR': 'Tem disponibilidade para mudança?', en: 'Are you open to relocation?' } },
  { field: 'availability', q: { 'pt-BR': 'Qual sua disponibilidade?', en: 'What is your availability?' } },
  { field: 'driversLicense', q: { 'pt-BR': 'Possui CNH?', en: "Do you have a driver's license?" } },
];

/**
 * Determinístico, sem LLM: responde só com `screeningFacts`.
 * Fato ausente => NEEDS_HUMAN (nunca chuta).
 */
const HUMAN_ONLY: { field: Field; q: Record<Language, string> }[] = [
  { field: 'visaStatus', q: { 'pt-BR': 'Precisa de visto/patrocínio?', en: 'Do you require visa sponsorship?' } },
  {
    field: 'workAuthorizationAbroad',
    q: { 'pt-BR': 'Autorizado a trabalhar fora do Brasil?', en: 'Are you legally authorized to work outside Brazil?' },
  },
];

export function answerScreening(profile: CandidateProfile, lang: Language): ScreeningAnswer[] {
  // Confirmação legal (visto/autorização no exterior): sempre humana, o fato vai só como nota.
  const humanOnly = HUMAN_ONLY.map(({ field, q }): ScreeningAnswer => ({
    question: q[lang],
    answer: null,
    status: 'NEEDS_HUMAN',
    sourceField: field,
    note: profile.screeningFacts[field],
  }));
  const regular = QUESTIONS.map(({ field, q }): ScreeningAnswer => {
    const v = profile.screeningFacts[field];
    return v
      ? { question: q[lang], answer: v, status: 'ANSWERED', sourceField: field }
      : { question: q[lang], answer: null, status: 'NEEDS_HUMAN', sourceField: field };
  });
  return [...regular, ...humanOnly];
}
