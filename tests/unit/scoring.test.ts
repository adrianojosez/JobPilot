import { describe, expect, it } from 'vitest';
import { applyFilters } from '../../src/scoring/filters';
import { scoreJob } from '../../src/scoring/scorer';
import { loadProfile } from '../../src/core/config';
import { NOW, makeJob, testConfig, testProfile } from '../helpers';

const profile = testProfile();

describe('filtros eliminatórios', () => {
  it('aceita vaga remota alinhada', () => {
    expect(applyFilters(makeJob(), profile)).toEqual([]);
  });

  it('elimina cargo fora do foco', () => {
    expect(applyFilters(makeJob({ title: 'Senior Account Executive' }), profile)).toContain('cargo fora do foco');
  });

  it('elimina júnior/estágio e aceita pleno', () => {
    expect(applyFilters(makeJob({ title: 'Junior Frontend Developer' }), profile).join()).toContain('senioridade');
    expect(applyFilters(makeJob({ title: 'Desenvolvedor Full Stack Pleno' }), profile)).toEqual([]);
  });

  it('elimina remoto restrito a outra região, mas aceita Worldwide/LATAM/sem região', () => {
    expect(applyFilters(makeJob({ location: 'USA Only' }), profile).join()).toContain('região');
    expect(applyFilters(makeJob({ location: 'Remote - US' }), profile).join()).toContain('região');
    expect(applyFilters(makeJob({ location: 'Worldwide' }), profile)).toEqual([]);
    expect(applyFilters(makeJob({ location: 'LATAM' }), profile)).toEqual([]);
    expect(applyFilters(makeJob({ location: 'Remote' }), profile)).toEqual([]);
  });

  it('híbrido/presencial só na Baixada Santista', () => {
    expect(applyFilters(makeJob({ workMode: 'hybrid', location: 'São Paulo, SP' }), profile).join()).toContain('fora das localidades');
    expect(applyFilters(makeJob({ workMode: 'hybrid', location: 'Santos, SP' }), profile)).toEqual([]);
    expect(applyFilters(makeJob({ workMode: 'onsite', location: 'São Vicente' }), profile)).toEqual([]);
  });

  it('elimina regime não aceito e modalidade não aceita', () => {
    const strict = testProfile({ employmentTypes: ['PJ'], workModes: ['remote'] });
    expect(applyFilters(makeJob({ employmentType: 'CLT' }), strict).join()).toContain('regime');
    expect(applyFilters(makeJob({ workMode: 'onsite', location: 'Santos' }), strict).join()).toContain('modalidade');
  });

  it('elimina vaga sem nenhuma tecnologia obrigatória e stack bloqueada', () => {
    expect(applyFilters(makeJob({ descriptionText: 'Vendas e atendimento.' }), profile)).toContain(
      'nenhuma tecnologia obrigatória citada',
    );
    expect(applyFilters(makeJob(), testProfile({ blockedStack: ['postgres'] })).join()).toContain('stack bloqueada');
  });

  it('elimina empresa bloqueada', () => {
    expect(applyFilters(makeJob(), testProfile({ blockedCompanies: ['acme'] }))).toContain('empresa bloqueada');
  });

  describe('salário', () => {
    const p = testProfile({ minSalary: [{ amount: 7000, currency: 'BRL', period: 'month', employmentType: 'PJ' }] });
    it('elimina abaixo do mínimo na mesma moeda', () => {
      const j = makeJob({ salary: { max: 5000, currency: 'BRL', period: 'month' } });
      expect(applyFilters(j, p)).toContain('salário abaixo do mínimo');
    });
    it('converte anual para mensal', () => {
      const low = makeJob({ salary: { max: 60000, currency: 'BRL', period: 'year' } }); // 5.000/mês
      expect(applyFilters(low, p).join()).toContain('salário');
      const ok = makeJob({ salary: { max: 120000, currency: 'BRL', period: 'year' } }); // 10.000/mês
      expect(applyFilters(ok, p)).toEqual([]);
    });
    it('não elimina quando moeda difere ou salário é desconhecido', () => {
      expect(applyFilters(makeJob({ salary: { max: 1000, currency: 'USD', period: 'month' } }), p)).toEqual([]);
      expect(applyFilters(makeJob(), p)).toEqual([]);
    });
  });
});

describe('salário mínimo do perfil real (PJ 7.000 / CLT 4.000)', () => {
  const real = loadProfile('data/profile.json');
  it('descarta PJ abaixo de 7.000 e CLT abaixo de 4.000; aceita acima; ignora moeda diferente', () => {
    const sal = (max: number, employmentType: 'PJ' | 'CLT', currency = 'BRL') =>
      makeJob({ employmentType, salary: { max, currency, period: 'month' } });
    expect(applyFilters(sal(6000, 'PJ'), real)).toContain('salário abaixo do mínimo');
    expect(applyFilters(sal(8000, 'PJ'), real)).toEqual([]);
    expect(applyFilters(sal(3500, 'CLT'), real)).toContain('salário abaixo do mínimo');
    expect(applyFilters(sal(4500, 'CLT'), real)).toEqual([]);
    expect(applyFilters(sal(2000, 'PJ', 'USD'), real)).toEqual([]);
  });

  it('híbrido preferido em localidade aceita pontua mais que presencial', () => {
    const cfg = testConfig();
    const hybrid = scoreJob(makeJob({ workMode: 'hybrid', location: 'Santos, SP' }), real, cfg, NOW);
    const onsite = scoreJob(makeJob({ workMode: 'onsite', location: 'Santos, SP' }), real, cfg, NOW);
    expect(hybrid.components.workMode).toBeGreaterThan(onsite.components.workMode!);
    expect(hybrid.pros.join()).toContain('modalidade preferida');
  });
});

describe('score', () => {
  const cfg = testConfig();

  it('fica entre 0 e 100 e traz prós', () => {
    const s = scoreJob(makeJob(), profile, cfg, NOW);
    expect(s.score).toBeGreaterThanOrEqual(0);
    expect(s.score).toBeLessThanOrEqual(100);
    expect(s.pros.join(' ')).toContain('100% remoto');
    expect(s.pros.join(' ')).toContain('stack em comum');
  });

  it('vaga forte pontua mais que vaga fraca', () => {
    const strong = scoreJob(makeJob(), profile, cfg, NOW);
    const weak = scoreJob(
      makeJob({
        title: 'Desenvolvedor PHP',
        workMode: 'unknown',
        employmentType: 'unknown',
        location: undefined,
        descriptionText: 'Experiência com Java, Rails e Kubernetes.',
        postedAt: '2026-08-01T00:00:00.000Z',
      }),
      profile,
      cfg,
      NOW,
    );
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(weak.cons.length).toBeGreaterThan(0);
  });

  it('lista tecnologias fora do perfil como contras', () => {
    const s = scoreJob(makeJob({ descriptionText: 'TypeScript, React e Kubernetes e Rust.' }), profile, cfg, NOW);
    expect(s.cons.join(' ')).toMatch(/Kubernetes/);
  });

  it('é determinístico e respeita pesos', () => {
    const j = makeJob();
    expect(scoreJob(j, profile, cfg, NOW)).toEqual(scoreJob(j, profile, cfg, NOW));
    const onlyStack = scoreJob(j, profile, { ...cfg, weights: { ...cfg.weights, title: 0, workMode: 0, seniority: 0, salary: 0, employment: 0, freshness: 0 } }, NOW);
    expect(onlyStack.components.title).toBe(0);
  });
});
