import type { CandidateProfile } from '../schemas/candidate-profile';
import type { JobPosting } from '../schemas/job-posting';
import { languageId } from './guard';
import type { Language } from './schemas';

const RULES = `REGRAS INEGOCIÁVEIS:
- Use APENAS fatos presentes no PERFIL. Nunca invente empresas, cargos, datas, métricas, números, tecnologias, idiomas, certificações ou nível de senioridade/liderança.
- Você pode reordenar, selecionar, destacar e reescrever a linguagem para refletir a vaga, sem mudar o fato.
- Cada frase deve trazer "sourceIds": ids do PERFIL (summaryFacts, experiência, bullets, projetos, skills, formação) que sustentam EXATAMENTE aquela frase.
- Não cite tecnologia, número, percentual, idioma ou certificação que não esteja nas fontes citadas naquela frase.
- Não declare onde o candidato mora, disponibilidade de mudança, disponibilidade presencial/híbrida nem autorizações de trabalho; a cidade da vaga pode ser citada apenas como local DA VAGA.
- Não mencione tecnologias da vaga que o perfil não tenha. Se a vaga pede algo ausente, simplesmente não fale disso.
- Responda SOMENTE com um objeto JSON válido, sem texto extra.`;

const langName = (l: Language) => (l === 'en' ? 'inglês (en)' : 'português do Brasil (pt-BR)');

/** Perfil sem dados de contato, com ids visíveis. */
export function profileForPrompt(p: CandidateProfile) {
  return {
    summaryFacts: p.basics.summaryFacts,
    experience: p.experience.map((e) => ({
      id: e.id, title: e.title, company: e.company, start: e.start, end: e.end,
      bullets: e.bullets.map((b) => ({ id: b.id, text: b.text, tech: b.tech })),
    })),
    projects: p.projects.map((x) => ({ id: x.id, name: x.name, description: x.description, tech: x.tech })),
    skills: p.skills.map((s) => ({ id: s.id, name: s.name })),
    education: p.education.map((e) => ({ id: e.id, degree: e.degree, institution: e.institution, notes: e.notes })),
    certifications: p.certifications,
    languages: p.languages.map((l, i) => ({ id: languageId(i), name: l.name, level: l.level })),
  };
}

/**
 * Prompt único para uso manual (colar no chat do Gemini): pede resume + cover
 * num só JSON, que depois é validado por `import-tailored` com a mesma trava.
 */
export function manualPrompt(profile: CandidateProfile, job: JobPosting, lang: Language): string {
  const r = resumePrompt(profile, job, lang);
  const c = coverPrompt(profile, job, lang);
  const grab = (s: string) => s.slice(s.indexOf('Formato:') + 'Formato:'.length).trim();
  return `${r.system}

${r.user.split('Formato:')[0]!.trim()}

TAREFA: gere DOIS documentos e devolva UM ÚNICO objeto JSON válido (sem markdown, sem comentários) com as chaves "resume" e "cover":

"resume" segue este formato:
${grab(r.user)}

"cover" segue este formato (não cite nome nem contato do candidato no texto):
${grab(c.user)}

Resposta final esperada: {"resume": {...}, "cover": {...}}`;
}

const jd = (job: JobPosting) =>
  `VAGA: ${job.title} — ${job.company}\nLocal: ${job.location ?? 'n/d'} | Modalidade: ${job.workMode}\n\nDESCRIÇÃO:\n${job.descriptionText.slice(0, 6000)}`;

export function resumePrompt(profile: CandidateProfile, job: JobPosting, lang: Language, feedback?: string[]) {
  return {
    system: `Você adapta currículos ao ATS sem alterar fatos.\n${RULES}`,
    user: `${jd(job)}\n\nPERFIL (fonte única de fatos):\n${JSON.stringify(profileForPrompt(profile))}\n\nIdioma de saída: ${langName(lang)}.\n\nFormato:\n{"language":"${lang}","summary":[{"text":"","sourceIds":[]}] (até 3 frases),"experience":[{"id":"<id da experiência>","bullets":[{"text":"","sourceIds":["<id do bullet>"]}]}] (ordene as experiências e bullets por relevância; omita bullets irrelevantes),"skills":["<id de skill>"] (por relevância à vaga),"projects":[{"id":"<id>","text":"","sourceIds":["<id>"]}] (apenas os relevantes)}${feedback?.length ? `\n\nSUA TENTATIVA ANTERIOR FOI REJEITADA PELA TRAVA ANTI-ALUCINAÇÃO. Corrija:\n- ${feedback.join('\n- ')}` : ''}`,
  };
}

export function coverPrompt(profile: CandidateProfile, job: JobPosting, lang: Language, feedback?: string[]) {
  return {
    system: `Você escreve mensagens de candidatura honestas e objetivas.\n${RULES}\n- Não mencione o nome do candidato nem dados de contato; assine fora do texto.`,
    user: `${jd(job)}\n\nPERFIL (fonte única de fatos):\n${JSON.stringify(profileForPrompt(profile))}\n\nIdioma de saída: ${langName(lang)}.\n\nFormato:\n{"language":"${lang}","recruiterMessage":{"text":"mensagem curta (até 4 frases) para o recrutador","sourceIds":[]},"paragraphs":[{"text":"","sourceIds":[]}] (carta com 2 a 3 parágrafos curtos)}${feedback?.length ? `\n\nSUA TENTATIVA ANTERIOR FOI REJEITADA PELA TRAVA ANTI-ALUCINAÇÃO. Corrija:\n- ${feedback.join('\n- ')}` : ''}`,
  };
}
