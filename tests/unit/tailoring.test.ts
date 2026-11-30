import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProfile } from '../../src/core/config';
import { guardCoverLetter, guardItems, guardResume } from '../../src/tailoring/guard';
import type { LlmClient } from '../../src/tailoring/llm-client';
import { buildResumeDoc, toHtml, toMarkdown } from '../../src/tailoring/render';
import type { CoverLetter, TailoredResume } from '../../src/tailoring/schemas';
import { answerScreening } from '../../src/tailoring/screening';
import { tailorJob } from '../../src/tailoring/tailor';
import { makeJob } from '../helpers';

const profile = loadProfile('data/profile.json');

const goodResume: TailoredResume = {
  language: 'pt-BR',
  summary: [
    { text: 'Desenvolvedor Full Stack com experiência em React, TypeScript e Node.js na plataforma TimeKeeping.', sourceIds: ['exp-3-b2'] },
  ],
  experience: [
    { id: 'exp-3', bullets: [{ text: 'Evolução da plataforma TimeKeeping no front-end e back-end com React, Angular, Node.js e .NET.', sourceIds: ['exp-3-b2'] }] },
    { id: 'exp-1', bullets: [{ text: 'Configuração de GA4 e Google Tag Manager, com integrações de conversão no RD Station.', sourceIds: ['exp-1-b3'] }] },
  ],
  skills: ['sk-1', 'sk-3'],
  projects: [{ id: 'proj-1', text: 'SaaS de aprovação de conteúdo com Next.js, TypeScript, PostgreSQL e Prisma.', sourceIds: ['proj-1'] }],
};
const goodCover: CoverLetter = {
  language: 'pt-BR',
  recruiterMessage: { text: 'Atuo com React e TypeScript e tenho interesse na vaga.', sourceIds: ['exp-3-b2'] },
  paragraphs: [{ text: 'Trabalhei na evolução da plataforma TimeKeeping com Node.js e React.', sourceIds: ['exp-3-b2'] }],
};

const check = (text: string, sourceIds: string[]) => guardItems([{ where: 't', text, sourceIds }], profile);

describe('trava anti-alucinação', () => {
  it('aprova conteúdo fiel às fontes', () => {
    expect(guardResume(goodResume, profile)).toEqual({ passed: true, violations: [] });
    expect(guardCoverLetter(goodCover, profile).passed).toBe(true);
  });

  it('rejeita tecnologia inventada', () => {
    const r = check('Experiência com Kubernetes e React.', ['exp-3-b2']);
    expect(r.passed).toBe(false);
    expect(r.violations.join()).toContain('Kubernetes');
  });

  it('rejeita tecnologia que existe no perfil mas não na fonte citada', () => {
    expect(check('Trabalho com React.', ['exp-1-b2']).passed).toBe(false); // exp-1-b2 só fala de SEO
  });

  it('rejeita números, percentuais e anos de experiência inventados', () => {
    expect(check('5 anos de experiência com React.', ['exp-3-b2']).passed).toBe(false);
    expect(check('Reduzi o tempo de carga em 30%.', ['exp-1-b1']).passed).toBe(false);
    expect(check('Cinco anos atuando com desenvolvimento web.', ['sum-1']).passed).toBe(false);
  });

  it('aceita números presentes na fonte (ex.: ano, GA4)', () => {
    expect(check('Desde março de 2022 em desenvolvimento web.', ['sum-1']).passed).toBe(true);
    expect(check('Configuração de GA4.', ['exp-1-b3']).passed).toBe(true);
  });

  it('rejeita idioma, certificação e liderança não sustentados', () => {
    expect(check('Inglês fluente para comunicação.', ['sum-1']).passed).toBe(false);
    expect(check('Certified AWS professional.', ['sum-1']).passed).toBe(false);
    expect(check('Liderou a equipe de front-end.', ['exp-3-b2']).passed).toBe(false);
  });

  it('rejeita afirmar residência, mudança ou disponibilidade de local não declaradas', () => {
    expect(check('Based in São Paulo.', ['sum-1']).passed).toBe(false);
    expect(check('Moro em São Paulo capital.', ['sum-1']).passed).toBe(false);
    expect(check('Available to relocate to São Paulo.', ['sum-1']).passed).toBe(false);
    expect(check('Estou disponível para mudança para São Paulo.', ['sum-1']).passed).toBe(false);
    // citar a cidade da VAGA, sem afirmar residência, continua permitido
    expect(check('I am applying for the São Paulo opening.', ['sum-1']).passed).toBe(true);
  });

  it('rejeita frase sem fontes, com fonte inexistente ou com placeholder', () => {
    expect(check('Desenvolvedor web.', []).violations.join()).toContain('sem sourceIds');
    expect(check('Desenvolvedor web.', ['exp-99']).violations.join()).toContain('inexistentes');
    expect(check('Contato [PREENCHER].', ['sum-1']).passed).toBe(false);
  });

  it('rejeita ids inexistentes de experiência, skill e projeto', () => {
    const bad: TailoredResume = {
      ...goodResume,
      experience: [{ id: 'exp-77', bullets: [] }],
      skills: ['sk-999'],
      projects: [{ id: 'proj-9', text: 'x', sourceIds: ['proj-1'] }],
    };
    expect(guardResume(bad, profile).violations).toHaveLength(3);
  });
});

describe('renderização', () => {
  const doc = buildResumeDoc(profile, goodResume);

  it('lê empresa, cargo e datas do perfil, não do LLM', () => {
    const md = toMarkdown(doc);
    expect(md).toContain('# Adriano José da Silva');
    expect(md).toContain('ModalGR / Mosten');
    expect(md).toContain('03/2022 – 01/2024');
    expect(md).toContain('01/2025 – Atual');
    expect(md).toContain('Fatec Baixada Santista');
    expect(md).not.toContain('PREENCHER');
  });

  it('inclui o contato do perfil no cabeçalho', () => {
    const md = toMarkdown(doc);
    expect(md).toContain('adrianojose.dev@gmail.com');
    expect(md).toContain('+55 13 98124-2306');
    expect(md).toContain('linkedin.com/in/adrianojosez');
    expect(doc.warnings.join()).not.toMatch(/E-mail ausente/);
  });

  it('avisa sobre contato ausente e não inventa', () => {
    const bare = { ...profile, basics: { ...profile.basics, email: undefined, phone: undefined } };
    const d = buildResumeDoc(bare, goodResume);
    expect(d.warnings.join()).toMatch(/E-mail ausente/);
    expect(toMarkdown(d)).not.toContain('@');
  });

  it('idiomas: Inglês (Intermediário) e tradução de rótulos em EN', () => {
    expect(toMarkdown(doc)).toContain('Inglês (Intermediário (leitura e compreensão técnica))');
    expect(toMarkdown(buildResumeDoc(profile, { ...goodResume, language: 'en' }))).toContain('English (Intermediate (technical reading and comprehension))');
  });

  it('trava aceita afirmar inglês intermediário citando o idioma do perfil, mas não fluência', () => {
    expect(check('Inglês intermediário.', ['lang-2']).passed).toBe(true);
    expect(check('English: intermediate level.', ['lang-2']).passed).toBe(true);
    expect(check('Inglês fluente.', ['lang-2']).passed).toBe(false);
  });

  it('gera HTML de coluna única escapado e traduz rótulos em EN', () => {
    const en = buildResumeDoc(profile, { ...goodResume, language: 'en' });
    const html = toHtml(en, 'en');
    expect(html).toContain('<h2>Experience</h2>');
    expect(html).toContain('Present');
    expect(html).toContain('Nancy &amp; Gasparini');
    expect(html).not.toContain('<table');
  });
});

describe('triagem', () => {
  it('só responde com fatos do perfil; ausente => NEEDS_HUMAN', () => {
    const a = answerScreening(profile, 'en');
    const status = Object.fromEntries(a.map((x) => [x.sourceField, x.status]));
    expect(status).toMatchObject({
      workAuthorization: 'ANSWERED',
      availability: 'ANSWERED',
      driversLicense: 'ANSWERED',
      salaryExpectation: 'ANSWERED',
      noticePeriod: 'NEEDS_HUMAN',
      relocation: 'NEEDS_HUMAN',
    });
    expect(a.filter((x) => x.status === 'NEEDS_HUMAN').every((x) => x.answer === null)).toBe(true);
    // visto / autorização fora do Brasil: SEMPRE humano; o fato do perfil vai só como nota
    const visa = a.find((x) => x.sourceField === 'visaStatus');
    const abroad = a.find((x) => x.sourceField === 'workAuthorizationAbroad');
    expect(visa).toMatchObject({ status: 'NEEDS_HUMAN', answer: null });
    expect(visa?.note).toContain('possui passaporte');
    expect(abroad).toMatchObject({ status: 'NEEDS_HUMAN', answer: null });
    expect(abroad?.note).toContain('Não confirmada');
    const withFact = answerScreening({ ...profile, screeningFacts: { noticePeriod: 'Imediato' } }, 'pt-BR');
    expect(withFact.find((x) => x.sourceField === 'noticePeriod')).toMatchObject({ status: 'ANSWERED', answer: 'Imediato' });
  });
});

describe('tailorJob', () => {
  const scripted = (responses: unknown[]): LlmClient & { calls: number } => {
    let i = 0;
    return {
      calls: 0,
      async complete() {
        this.calls++;
        const r = responses[Math.min(i++, responses.length - 1)];
        return '```json\n' + JSON.stringify(r) + '\n```';
      },
    };
  };
  const job = makeJob({ descriptionText: 'We are hiring a full stack engineer to work with the team on React and Node.js. You will build features for our users.' });
  const tmp = () => mkdtempSync(join(tmpdir(), 'jp-'));

  it('grava documentos quando tudo passa na trava', async () => {
    const outRoot = tmp();
    const llm = scripted([goodResume, goodCover]);
    const r = await tailorJob({ job, profile, llm, outRoot, pdf: false });
    expect(r.ok).toBe(true);
    expect(r.language).toBe('en');
    expect(Object.keys(r.files)).toEqual(
      expect.arrayContaining(['resume.md', 'cover.md', 'recruiter-message.md', 'answers.json', 'audit.json']),
    );
    expect(readFileSync(r.files['resume.md']!, 'utf8')).toContain('TimeKeeping');
  });

  it('tenta de novo com feedback e aceita a segunda tentativa', async () => {
    const bad = { ...goodResume, summary: [{ text: 'Especialista em Kubernetes.', sourceIds: ['exp-3-b2'] }] };
    const llm = scripted([bad, goodResume, goodCover]);
    const r = await tailorJob({ job, profile, llm, outRoot: tmp(), pdf: false });
    expect(r.ok).toBe(true);
    expect(r.attempts.resume).toBe(2);
  });

  it('rejeita e NÃO grava nada se a trava reprovar em todas as tentativas', async () => {
    const outRoot = tmp();
    const bad = { ...goodResume, summary: [{ text: '10 anos de experiência com Kubernetes.', sourceIds: ['sum-1'] }] };
    const r = await tailorJob({ job, profile, llm: scripted([bad, bad, goodCover]), outRoot, pdf: false });
    expect(r.ok).toBe(false);
    expect(r.guard.resume.passed).toBe(false);
    expect(existsSync(join(outRoot, job.id))).toBe(false);
    expect(readdirSync(outRoot)).toHaveLength(0);
  });

  it('trata JSON inválido do LLM como falha, sem lançar', async () => {
    const llm: LlmClient = { complete: async () => 'desculpe, não consigo' };
    const r = await tailorJob({ job, profile, llm, outRoot: tmp(), pdf: false });
    expect(r.ok).toBe(false);
    expect(r.guard.resume.violations.join()).toContain('erro');
  });
});
