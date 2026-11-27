import { describe, expect, it } from 'vitest';
import { contentKey, dedupe, normalizeUrl } from '../../src/scoring/dedupe';
import { makeJob } from '../helpers';

describe('normalizeUrl', () => {
  it('ignora tracking, hash, www e barra final', () => {
    expect(normalizeUrl('https://www.Example.com/jobs/1/?utm_source=x&gh_src=y#top')).toBe(
      normalizeUrl('https://example.com/jobs/1'),
    );
  });
  it('mantém parâmetros significativos', () => {
    expect(normalizeUrl('https://example.com/job?id=1')).not.toBe(normalizeUrl('https://example.com/job?id=2'));
  });
});

describe('contentKey', () => {
  it('ignora acentos, caixa e ruído no título', () => {
    expect(contentKey('Acme Ltda', 'Desenvolvedor Full Stack (Remoto)', 'São Paulo')).toBe(
      contentKey('acme ltda', 'desenvolvedor full stack', 'Sao Paulo'),
    );
  });
  it('separa localidades diferentes', () => {
    expect(contentKey('Acme', 'Engineer', 'Santos')).not.toBe(contentKey('Acme', 'Engineer', 'Recife'));
  });
});

describe('dedupe', () => {
  it('remove duplicata por URL e por conteúdo (entre fontes), mantendo a primeira', () => {
    const a = makeJob({ url: 'https://boards.greenhouse.io/acme/jobs/1?gh_src=a' });
    const sameUrl = makeJob({ url: 'https://boards.greenhouse.io/acme/jobs/1' });
    const otherSource = makeJob({ source: 'remotive', url: 'https://remotive.com/x/1' });
    const different = makeJob({ url: 'https://example.com/jobs/2', title: 'Tech Lead', company: 'Other' });
    const { unique, duplicates } = dedupe([a, sameUrl, otherSource, different]);
    expect(unique.map((j) => j.id)).toEqual([a.id, different.id]);
    expect(duplicates.map((d) => d.reason)).toEqual(['url', 'content']);
  });

  it('respeita chaves já vistas (idempotência entre execuções)', () => {
    const a = makeJob();
    const { unique } = dedupe([a], { urlKeys: new Set([a.dedupeKey]) });
    expect(unique).toHaveLength(0);
  });
});
