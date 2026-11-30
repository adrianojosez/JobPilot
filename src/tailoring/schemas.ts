import { z } from 'zod';

export const Language = z.enum(['pt-BR', 'en']);
export type Language = z.infer<typeof Language>;

/** Frase gerada + ids do perfil que a sustentam (rastreabilidade obrigatória). */
export const Claim = z.object({
  text: z.string().min(1),
  sourceIds: z.array(z.string()),
});
export type Claim = z.infer<typeof Claim>;

/**
 * O LLM só escolhe e reordena por ID e reescreve texto citando fontes.
 * Empresa, cargo, datas, formação e contato NUNCA vêm do LLM: são lidos do perfil.
 */
export const TailoredResume = z.object({
  language: Language,
  summary: z.array(Claim).max(4),
  experience: z.array(z.object({ id: z.string(), bullets: z.array(Claim) })),
  /** ids de skills, em ordem de relevância para a vaga */
  skills: z.array(z.string()),
  projects: z.array(z.object({ id: z.string(), text: z.string().min(1), sourceIds: z.array(z.string()) })),
});
export type TailoredResume = z.infer<typeof TailoredResume>;

export const CoverLetter = z.object({
  language: Language,
  recruiterMessage: Claim,
  paragraphs: z.array(Claim).min(1).max(5),
});
export type CoverLetter = z.infer<typeof CoverLetter>;

export interface ScreeningAnswer {
  question: string;
  answer: string | null;
  status: 'ANSWERED' | 'NEEDS_HUMAN';
  sourceField?: string;
  /** contexto só para o humano (ex.: o fato do perfil), nunca preenchido em formulários */
  note?: string;
}
