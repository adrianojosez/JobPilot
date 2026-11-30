import { describe, expect, it } from 'vitest';
import { findPlaceholders, loadProfile } from '../../src/core/config';

describe('data/profile.json', () => {
  it('é válido no schema e não tem [PREENCHER]', () => {
    const p = loadProfile('data/profile.json');
    expect(p.basics.fullName).toBe('Adriano José da Silva');
    expect(p.experience.length).toBeGreaterThan(0);
  });

  it('o template de exemplo é rejeitado por conter placeholders', () => {
    expect(() => loadProfile('data/profile.example.json')).toThrow(/PREENCHER/);
  });

  it('findPlaceholders aponta o caminho', () => {
    expect(findPlaceholders({ a: [{ b: 'x [PREENCHER]' }] })).toEqual(['$.a[0].b']);
  });
});
