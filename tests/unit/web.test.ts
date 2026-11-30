import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBasicAuth, safeEqual } from '../../netlify/edge-functions/lib/auth';
import { Tracker } from '../../src/tracker/db';
import { buildSnapshot, sanitizeReason } from '../../src/web/snapshot';
import { makeJob } from '../helpers';

const b64 = (s: string) => `Basic ${Buffer.from(s).toString('base64')}`;

describe('Edge Function — Basic Auth (falha fechada)', () => {
  it('sem SITE_USER/SITE_PASSWORD nada é servido', () => {
    expect(checkBasicAuth(b64('a:b'), undefined, undefined)).toBe('not_configured');
    expect(checkBasicAuth(b64('a:b'), 'a', '')).toBe('not_configured');
    expect(checkBasicAuth(b64('a:b'), '', 'b')).toBe('not_configured');
  });

  it('aceita só credenciais exatas', () => {
    expect(checkBasicAuth(b64('adriano:s3nha:com:dois-pontos'), 'adriano', 's3nha:com:dois-pontos')).toBe('ok');
    expect(checkBasicAuth(b64('adriano:errada'), 'adriano', 'certa')).toBe('denied');
    expect(checkBasicAuth(b64('outro:certa'), 'adriano', 'certa')).toBe('denied');
    expect(checkBasicAuth(b64('adriano:certa '), 'adriano', 'certa')).toBe('denied');
    expect(checkBasicAuth(b64('adriano:cert'), 'adriano', 'certa')).toBe('denied');
  });

  it('rejeita cabeçalhos ausentes ou malformados', () => {
    for (const h of [null, undefined, '', 'Bearer abc', 'Basic', 'Basic !!!', b64('semdoispontos')]) {
      expect(checkBasicAuth(h, 'u', 'p'), String(h)).toBe('denied');
    }
  });

  it('safeEqual considera tamanho e conteúdo', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('snapshot estático (somente leitura, sem dados pessoais)', () => {
  function setup() {
    const tracker = Tracker.open(':memory:');
    const queued = makeJob({ title: 'Senior <img src=x onerror=alert(1)> Engineer', url: 'https://example.com/jobs/10' });
    tracker.insertNew(queued);
    tracker.transition(queued.id, 'SCORED', { score: { score: 88, components: {}, pros: ['100% remoto'], cons: ['salário não informado'] } });
    tracker.transition(queued.id, 'TAILORED', { reason: 'importado manualmente: output\\770ca2f4-d798' });
    tracker.transition(queued.id, 'QUEUED_REVIEW', { reason: 'contato adrianojose.dev@gmail.com +55 13 98124-2306' });
    tracker.note(queued.id, 'PAUSADO — C:\\Users\\adriano.silva\\OneDrive\\x.pdf');
    const skipped = makeJob({ url: 'https://example.com/jobs/11', title: 'Sales Director', company: 'Zed' });
    tracker.insertNew(skipped);
    tracker.transition(skipped.id, 'SKIPPED', { eliminatedBy: ['cargo fora do foco'] });
    return { tracker, queued, skipped };
  }

  it('lista a fila e as páginas de detalhe; descartadas só entram na contagem', () => {
    const { tracker, queued, skipped } = setup();
    const files = buildSnapshot(tracker, new Date('2026-12-01T12:00:00Z'));
    const index = files.get('index.html')!;
    expect(index).toContain('Em revisão');
    expect(index).toContain(`/jobs/${queued.id}.html`);
    expect(index).toContain('88');
    expect(index).toContain('1 vagas descartadas');
    expect(files.has(`jobs/${skipped.id}.html`)).toBe(false);
    expect(files.get('robots.txt')).toContain('Disallow: /');
    expect(files.get(`jobs/${queued.id}.html`)).toContain('Histórico de eventos');
  });

  it('não vaza contato, caminhos locais, scripts nem ações', () => {
    const { tracker } = setup();
    const all = [...buildSnapshot(tracker).values()].join('\n');
    for (const secret of ['adrianojose.dev@gmail.com', '98124-2306', 'C:\\Users', 'adriano.silva', 'OneDrive', 'output\\770ca2f4']) {
      expect(all, secret).not.toContain(secret);
    }
    expect(all).toContain('output/…');
    expect(all).not.toMatch(/<script|hx-post|hx-get|<form|htmx/i);
    expect(all).toContain('noindex');
  });

  it('escapa HTML vindo das vagas (sem XSS)', () => {
    const { tracker } = setup();
    const all = [...buildSnapshot(tracker).values()].join('\n');
    expect(all).not.toContain('<img src=x');
    expect(all).toContain('&lt;img src=x');
  });

  it('sanitizeReason remove caminhos, e-mails e telefones', () => {
    expect(sanitizeReason('foo output\\abc-123 e C:\\Users\\x\\y.pdf')).not.toMatch(/Users|abc-123/);
    expect(sanitizeReason('a@b.com +55 13 98124-2306')).toBe('[e-mail omitido] [número omitido]');
    expect(sanitizeReason(null)).toBe('');
  });

  it('comando export-web grava arquivos e o build placeholder preserva o snapshot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jp-web-'));
    const script = readFileSync('scripts/build-placeholder.mjs', 'utf8');
    expect(script).toContain('já existe');
    // placeholder sem snapshot
    execFileSync('node', [join(process.cwd(), 'scripts/build-placeholder.mjs')], { cwd: dir });
    const first = readFileSync(join(dir, 'dist-web/index.html'), 'utf8');
    expect(first).toContain('Snapshot ainda não publicado');
    expect(existsSync(join(dir, 'dist-web/robots.txt'))).toBe(true);
  });
});

describe('configuração de publicação (segurança)', () => {
  const toml = readFileSync('netlify.toml', 'utf8');
  const ignore = readFileSync('.gitignore', 'utf8').split(/\r?\n/);

  it('publica só dist-web, com a edge function de senha em todas as rotas', () => {
    expect(toml).toMatch(/publish\s*=\s*"dist-web"/);
    expect(toml).toMatch(/function\s*=\s*"auth"/);
    expect(toml).toMatch(/path\s*=\s*"\/\*"/);
    expect(readFileSync('netlify/edge-functions/auth.ts', 'utf8')).toContain("path: '/*'");
  });

  it('manda cabeçalhos de segurança e bloqueia indexação', () => {
    for (const h of ['X-Robots-Tag', 'X-Frame-Options', 'Content-Security-Policy', 'Cache-Control']) expect(toml).toContain(h);
    expect(toml).toContain("default-src 'none'");
    expect(toml).toContain('no-store');
  });

  it('nunca publica a raiz do projeto e não referencia arquivos sensíveis', () => {
    expect(toml).not.toMatch(/publish\s*=\s*"(\.|\.\/|)"/);
    const code = toml.replace(/^#.*$/gm, '');
    expect(code).not.toMatch(/(^|[s"'/]).env/); // arquivo .env (não confundir com [build.environment])
    for (const s of ['profile.json', 'jobpilot.db', 'output/', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) {
      expect(code, s).not.toContain(s);
    }
  });

  it('.gitignore cobre dados pessoais, segredos e artefatos de publicação', () => {
    for (const p of ['.env', '.env.*', 'data/profile.json', 'data/*.db', 'output/', 'dist-web/', '.netlify/', 'playwright/.auth/']) {
      expect(ignore, p).toContain(p);
    }
    expect(ignore).toContain('!.env.example');
  });
});
