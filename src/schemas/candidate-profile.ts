import { z } from 'zod';
import { EmploymentType, Seniority, WorkMode } from './job-posting';

const YearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use o formato YYYY-MM');
const Id = z.string().min(1);

export const Money = z.object({
  amount: z.number().nonnegative(),
  currency: z.string().length(3),
  period: z.enum(['month', 'year', 'hour']),
  /** se omitido, vale para qualquer regime */
  employmentType: EmploymentType.optional(),
});
export type Money = z.infer<typeof Money>;

export const CandidateProfile = z.object({
  basics: z.object({
    fullName: z.string(),
    /** opcional: ausente => o gerador de currículo avisa que falta contato */
    email: z.string().optional(),
    phone: z.string().optional(),
    location: z.string(),
    country: z.string(),
    headline: z.string(),
    links: z.object({
      linkedin: z.string().optional(),
      github: z.string().optional(),
      portfolio: z.string().optional(),
    }),
    summaryFacts: z.array(z.object({ id: Id, text: z.string() })),
  }),
  preferences: z.object({
    workModes: z.array(WorkMode),
    /** modalidades preferidas (subconjunto de workModes); afeta só a pontuação */
    preferredWorkModes: z.array(WorkMode).default([]),
    employmentTypes: z.array(EmploymentType),
    targetSeniorities: z.array(Seniority),
    /** palavras-chave (minúsculas): o título da vaga precisa conter ao menos uma */
    targetTitleKeywords: z.array(z.string()),
    /** a vaga precisa citar ao menos uma destas tecnologias */
    mustHaveAnyStack: z.array(z.string()),
    primaryStack: z.array(z.string()),
    niceToHaveStack: z.array(z.string()),
    blockedStack: z.array(z.string()),
    blockedCompanies: z.array(z.string()),
    /** cidades onde híbrido/presencial é aceitável */
    onsiteLocations: z.array(z.string()),
    /** regiões aceitas em vagas remotas com restrição geográfica */
    remoteRegionsOk: z.array(z.string()),
    /** vazio = sem filtro salarial */
    minSalary: z.array(Money),
    languages: z.array(z.enum(['pt-BR', 'en'])),
  }),
  experience: z.array(
    z.object({
      id: Id,
      company: z.string(),
      title: z.string(),
      location: z.string().optional(),
      /** ausente = data desconhecida; nunca deve ser inventada */
      start: YearMonth.optional(),
      end: YearMonth.nullable().optional(),
      tech: z.array(z.string()),
      bullets: z.array(
        z.object({
          id: Id,
          text: z.string(),
          metrics: z.array(z.string()).optional(),
          tech: z.array(z.string()),
        }),
      ),
    }),
  ),
  education: z.array(
    z.object({
      id: Id,
      institution: z.string(),
      degree: z.string(),
      start: YearMonth.optional(),
      end: YearMonth.nullable().optional(),
      notes: z.array(z.string()).optional(),
    }),
  ),
  certifications: z.array(
    z.object({
      id: Id,
      name: z.string(),
      issuer: z.string().optional(),
      year: z.number().optional(),
    }),
  ),
  projects: z.array(
    z.object({
      id: Id,
      name: z.string(),
      description: z.string(),
      url: z.string().optional(),
      tech: z.array(z.string()),
    }),
  ),
  skills: z.array(
    z.object({
      id: Id,
      name: z.string(),
      level: z.enum(['basic', 'intermediate', 'advanced', 'expert']).optional(),
      years: z.number().optional(),
      aliases: z.array(z.string()),
    }),
  ),
  languages: z.array(z.object({ name: z.string(), level: z.string().optional() })),
  /** fatos usados em triagens; ausente => NEEDS_HUMAN, nunca chute */
  screeningFacts: z.object({
    workAuthorization: z.string().optional(),
    noticePeriod: z.string().optional(),
    salaryExpectation: z.string().optional(),
    relocation: z.string().optional(),
    availability: z.string().optional(),
    driversLicense: z.string().optional(),
    /** situação de visto/permissão: só referência humana, NUNCA preenchida automaticamente */
    visaStatus: z.string().optional(),
    /** autorização para trabalhar fora do Brasil: só referência humana */
    workAuthorizationAbroad: z.string().optional(),
  }),
});
export type CandidateProfile = z.infer<typeof CandidateProfile>;
