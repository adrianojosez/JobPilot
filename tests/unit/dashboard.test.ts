import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildDashboard, MemoryNotifier } from '../../src/dashboard/server';
import type { ApplyResult } from '../../src/executor/runner';
import { Tracker } from '../../src/tracker/db';
import { makeJob, silentLogger } from '../helpers';

const HX = { 'hx-request': 'true' };

function setup(applyImpl?: () => Promise<ApplyResult>) {
  const tracker = Tracker.open(':memory:');
  const outRoot = mkdtempSync(join(tmpdir(), 'jp-dash-'));
  const job = makeJob({ title: 'Senior <script>alert(1)</script> Engineer', descriptionText: 'Descrição original da vaga com React.' });
  tracker.insertNew(job);
  tracker.transition(job.id, 'SCORED', { score: { score: 82, components: {}, pros: ['100% remoto'], cons: ['salário não informado'] } });
  tracker.transition(job.id, 'TAILORED');
  tracker.transition(job.id, 'QUEUED_REVIEW');
  mkdirSync(join(outRoot, job.id));
  writeFileSync(join(outRoot, job.id, 'resume.html'), '<html><body>CURRICULO-GERADO</body></html>');
  writeFileSync(join(outRoot, job.id, 'cover.md'), 'COVER-LETTER-TEXTO');
  writeFileSync(join(outRoot, job.id, 'recruiter-message.md'), 'MSG-RECRUTADOR');
  writeFileSync(join(outRoot, job.id, 'secret.txt'), 'segredo');
  writeFileSync(
    join(outRoot, job.id, 'answers.json'),
    JSON.stringify([
      { question: 'Qual sua pretensão salarial?', answer: null, status: 'NEEDS_HUMAN' },
      { question: 'Possui CNH?', answer: 'Possui CNH categoria B.', status: 'ANSWERED' },
    ]),
  );
  const apply = vi.fn(applyImpl ?? (async () => ({ outcome: 'FILLED_AWAITING_HUMAN', blockers: [], filled: [], reason: 'x' }) as ApplyResult));
  const app = buildDashboard({ tracker, logger: silentLogger, notifier: new MemoryNotifier(), apply, outRoot });
  return { app, tracker, job, apply };
}

describe('dashboard', () => {
  it('mostra o funil com contadores e a fila de revisão com score e prós/contras', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('QUEUED_REVIEW');
    expect(res.body).toMatch(/<small>Em revisão<\/small><b>1<\/b>/);
    expect(res.body).toMatch(/<small>Aplicada<\/small><b>0<\/b>/);
    expect(res.body).toContain('href="/?status=QUEUED_REVIEW"'); // valor do enum preservado na rota
    expect(res.body).toContain('Pontuação');
    expect(res.body).toContain('82');
    expect(res.body).toContain('100% remoto');
    expect(res.body).toContain('salário não informado');
  });

  it('escapa HTML (sem XSS vindo de títulos de vagas)', async () => {
    const { app, job } = setup();
    const list = await app.inject({ method: 'GET', url: '/' });
    const page = await app.inject({ method: 'GET', url: `/jobs/${job.id}` });
    for (const body of [list.body, page.body]) {
      expect(body).not.toContain('<script>alert(1)');
      expect(body).toContain('&lt;script&gt;');
    }
  });

  it('inspeção lado a lado: JD, currículo, cover, recrutador, triagem e eventos', async () => {
    const { app, job } = setup();
    const res = await app.inject({ method: 'GET', url: `/jobs/${job.id}` });
    expect(res.body).toContain('Descrição original da vaga');
    expect(res.body).toContain(`/jobs/${job.id}/files/resume.html`);
    expect(res.body).toContain('COVER-LETTER-TEXTO');
    expect(res.body).toContain('MSG-RECRUTADOR');
    expect(res.body).toContain('Requer resposta humana');
    expect(res.body).toContain('title="NEEDS_HUMAN"');
    expect(res.body).toContain('Possui CNH categoria B.');
    expect(res.body).toContain('Pontuada → Currículo gerado');
    expect(res.body).toContain('Situação:');
    expect(res.body).toContain('PJ / Remoto');
    expect(res.body).toContain('Aprovar e disparar candidatura');
  });

  it('serve só arquivos da whitelist e bloqueia path traversal', async () => {
    const { app, job } = setup();
    const ok = await app.inject({ method: 'GET', url: `/jobs/${job.id}/files/resume.html` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('CURRICULO-GERADO');
    expect(ok.headers['content-security-policy']).toContain('sandbox');
    expect((await app.inject({ method: 'GET', url: `/jobs/${job.id}/files/secret.txt` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/jobs/${job.id}/files/..%2F..%2Fpackage.json` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/jobs/nao-existe/files/resume.html` })).statusCode).toBe(404);
  });

  it('bloqueia POST sem HTMX e hosts externos', async () => {
    const { app, job } = setup();
    expect((await app.inject({ method: 'POST', url: `/jobs/${job.id}/skip` })).statusCode).toBe(403);
    const r = await app.inject({ method: 'GET', url: '/', headers: { host: 'evil.com' } });
    expect(r.statusCode).toBe(403);
  });

  it('Pular: QUEUED_REVIEW -> SKIPPED e registra evento', async () => {
    const { app, tracker, job } = setup();
    const res = await app.inject({ method: 'POST', url: `/jobs/${job.id}/skip`, headers: HX });
    expect(res.statusCode).toBe(200);
    expect(tracker.get(job.id)?.status).toBe('SKIPPED');
    expect(tracker.events(job.id).at(-1)?.reason).toContain('dashboard');
  });

  it('Marcar aplicada manualmente e depois INTERVIEW / REJECTED; transição ilegal => 409', async () => {
    const { app, tracker, job } = setup();
    await app.inject({ method: 'POST', url: `/jobs/${job.id}/applied`, headers: HX });
    expect(tracker.get(job.id)?.status).toBe('APPLIED');
    await app.inject({ method: 'POST', url: `/jobs/${job.id}/interview`, headers: HX });
    expect(tracker.get(job.id)?.status).toBe('INTERVIEW');
    const bad = await app.inject({ method: 'POST', url: `/jobs/${job.id}/applied`, headers: HX });
    expect(bad.statusCode).toBe(409);
    expect(tracker.get(job.id)?.status).toBe('INTERVIEW');
    await app.inject({ method: 'POST', url: `/jobs/${job.id}/rejected`, headers: HX });
    expect(tracker.get(job.id)?.status).toBe('REJECTED');
  });

  it('Aprovar dispara o executor uma única vez (sem duplo clique)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { app, apply, job, tracker } = setup(async () => {
      await gate;
      return { outcome: 'FILLED_AWAITING_HUMAN', blockers: [], filled: [], reason: 'x' };
    });
    const first = await app.inject({ method: 'POST', url: `/jobs/${job.id}/approve`, headers: HX });
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain('Executor iniciado');
    const second = await app.inject({ method: 'POST', url: `/jobs/${job.id}/approve`, headers: HX });
    expect(second.statusCode).toBe(409);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(tracker.events(job.id).some((e) => /aprovada pelo usuário/.test(e.reason ?? ''))).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 10));
    const third = await app.inject({ method: 'POST', url: `/jobs/${job.id}/approve`, headers: HX });
    expect(third.statusCode).toBe(200); // liberado após terminar (o runner decide se recusa)
  });

  it('Aprovar fora de QUEUED_REVIEW é recusado', async () => {
    const { app, apply, job, tracker } = setup();
    tracker.transition(job.id, 'SKIPPED');
    const res = await app.inject({ method: 'POST', url: `/jobs/${job.id}/approve`, headers: HX });
    expect(res.statusCode).toBe(409);
    expect(apply).not.toHaveBeenCalled();
  });

  it('exporta o prompt manual (só com perfil carregado), sem vazar contato', async () => {
    const { loadProfile } = await import('../../src/core/config');
    const { tracker, job, apply } = setup();
    const app = buildDashboard({
      tracker, logger: silentLogger, notifier: new MemoryNotifier(), apply, profile: loadProfile('data/profile.json'),
    });
    const page = await app.inject({ method: 'GET', url: `/jobs/${job.id}` });
    expect(page.body).toContain(`/jobs/${job.id}/prompt`);
    const res = await app.inject({ method: 'GET', url: `/jobs/${job.id}/prompt` });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('REGRAS INEGOCIÁVEIS');
    expect(res.body).toContain('exp-3-b2');
    expect(res.body).not.toContain('adrianojose.dev@gmail.com');
    expect(res.body).toContain('import-tailored');
    const off = setup();
    expect((await off.app.inject({ method: 'GET', url: `/jobs/${off.job.id}/prompt` })).statusCode).toBe(404);
  });

  it('serve o htmx localmente (sem CDN)', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/static/htmx.min.js' });
    expect(res.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/' })).body).not.toContain('unpkg.com');
  });
});
