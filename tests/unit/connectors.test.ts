import { describe, expect, it } from 'vitest';
import { parseGreenhouse } from '../../src/connectors/greenhouse';
import { parseLever } from '../../src/connectors/lever';
import { parseRemotive } from '../../src/connectors/remotive';
import { JobPosting } from '../../src/schemas/job-posting';
import { NOW, fixture } from '../helpers';

describe('Greenhouse', () => {
  const jobs = parseGreenhouse(fixture('greenhouse/jobs.json'), 'acme', NOW);

  it('normaliza para o schema JobPosting', () => {
    expect(jobs).toHaveLength(3);
    for (const j of jobs) expect(() => JobPosting.parse(j)).not.toThrow();
  });

  it('decodifica HTML escapado e extrai tech, modalidade, regime e senioridade', () => {
    const j = jobs[0]!;
    expect(j.descriptionText).not.toContain('<');
    expect(j.descriptionText).toContain('TypeScript');
    expect(j.techStack).toEqual(expect.arrayContaining(['TypeScript', 'React', 'Node.js', 'PostgreSQL']));
    expect(j.workMode).toBe('remote');
    expect(j.employmentType).toBe('international_contract');
    expect(j.seniority).toBe('senior');
    expect(j.language).toBe('en');
  });
});

describe('Lever', () => {
  const jobs = parseLever(fixture('lever/postings.json'), 'beta', NOW);

  it('mapeia campos, salário e idioma', () => {
    const j = jobs[0]!;
    expect(j.workMode).toBe('remote');
    expect(j.employmentType).toBe('PJ');
    expect(j.salary).toEqual({ min: 9000, max: 12000, currency: 'BRL', period: 'month' });
    expect(j.seniority).toBe('mid');
    expect(j.language).toBe('pt-BR');
    expect(j.descriptionText).toContain('REST APIs');
    expect(j.applyUrl).toContain('/apply');
  });

  it('mapeia on-site', () => {
    expect(jobs[1]!.workMode).toBe('onsite');
    expect(jobs[1]!.techStack).toEqual(expect.arrayContaining(['Go', 'Kubernetes', 'AWS']));
  });
});

describe('Remotive', () => {
  const jobs = parseRemotive(fixture('remotive/jobs.json'), NOW);

  it('marca tudo como remoto e usa job_type=contract como contrato internacional', () => {
    expect(jobs.every((j) => j.workMode === 'remote')).toBe(true);
    expect(jobs[0]!.employmentType).toBe('international_contract');
    expect(jobs[0]!.location).toBe('Worldwide');
  });

  it('não confunde React com React Native', () => {
    expect(jobs[0]!.techStack).toContain('React');
    expect(jobs[0]!.techStack).not.toContain('React Native');
  });
});
