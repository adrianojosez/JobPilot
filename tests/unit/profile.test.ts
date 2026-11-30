import { describe, expect, it } from 'vitest';
import { findPlaceholders, loadProfile } from '../../src/core/config';

describe('data/profile.json', () => {
  it('é válido no schema e não tem [PREENCHER]', () => {
    const p = loadProfile('data/profile.json');
    expect(p.basics.fullName).toBe('Adriano José da Silva');
    expect(p.experience.length).toBeGreaterThan(0);
  });

  it('contém os dados atualizados (contato, salário, idioma, triagem)', () => {
    const p = loadProfile('data/profile.json');
    expect(p.basics).toMatchObject({ location: 'São Vicente, SP', country: 'Brasil', email: 'adrianojose.dev@gmail.com' });
    expect(p.basics.links.portfolio).toBe('https://adrianojosedev.netlify.app/');
    expect(p.preferences.minSalary).toEqual([
      { amount: 7000, currency: 'BRL', period: 'month', employmentType: 'PJ' },
      { amount: 4000, currency: 'BRL', period: 'month', employmentType: 'CLT' },
    ]);
    expect(p.preferences.preferredWorkModes).toEqual(['remote', 'hybrid']); // ordem = prioridade
    expect(p.preferences.onsiteLocations).toEqual(expect.arrayContaining(['São Paulo', 'Santos', 'São Vicente']));
    expect(p.basics.location).toBe('São Vicente, SP'); // residência não muda
    expect(p.languages.find((l) => l.name === 'Inglês')?.level).toContain('leitura e compreensão técnica');
    expect(p.screeningFacts.workAuthorizationAbroad).toContain('Não confirmada');
    // fatos já validados continuam intactos e com os mesmos ids
    expect(p.experience.map((e) => e.id)).toEqual(['exp-1', 'exp-2', 'exp-3', 'exp-4']);
    expect(p.education.map((e) => e.id)).toEqual(['edu-1', 'edu-2']);
    expect(p.skills.find((s) => s.id === 'sk-1')?.name).toBe('TypeScript');
  });

  it('o template de exemplo é rejeitado por conter placeholders', () => {
    expect(() => loadProfile('data/profile.example.json')).toThrow(/PREENCHER/);
  });

  it('findPlaceholders aponta o caminho', () => {
    expect(findPlaceholders({ a: [{ b: 'x [PREENCHER]' }] })).toEqual(['$.a[0].b']);
  });
});
