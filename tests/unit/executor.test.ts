import { chromium, type Browser } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyToJob, type ApplyResult } from '../../src/executor/runner';
import type { BrowserLauncher } from '../../src/executor/types';
import type { JobPosting } from '../../src/schemas/job-posting';
import type { ScreeningAnswer } from '../../src/tailoring/schemas';
import { Tracker } from '../../src/tracker/db';
import { makeJob, silentLogger, testProfile } from '../helpers';

const LEVER_BASE = 'https://jobs.lever.co/acme/123';
const GH_URL = 'https://boards.greenhouse.io/acme/jobs/55';

const leverForm = (extra = '') => `<html><body><form action="/acme/123/thanks" method="get">
<input name="name" required><input name="email" type="email" required><input name="phone">
<input name="org"><input name="urls[LinkedIn]"><input name="urls[GitHub]">
<input type="file" name="resume" required>${extra}
<button id="btn-submit" type="submit">Submit application</button></form></body></html>`;

const ghForm = `<html><body><form action="/acme/jobs/55/confirmation" method="get">
<label for="first_name">First Name</label><input id="first_name" name="first_name" required>
<label for="last_name">Last Name</label><input id="last_name" name="last_name" required>
<label for="email">Email</label><input id="email" name="email" type="email" required>
<label for="phone">Phone</label><input id="phone" name="phone">
<div id="resume_fieldset"><input type="file" id="resume" name="resume"></div>
<label for="li">LinkedIn Profile</label><input id="li" name="li">
<label for="gh">GitHub URL</label><input id="gh" name="gh">
<button id="submit_app" type="submit">Submit Application</button></form></body></html>`;

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser.close();
});

function setup(pages: Record<string, string>) {
  const requests: string[] = [];
  const launcher: BrowserLauncher = {
    async launch() {
      const context = await browser.newContext();
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        requests.push(url.pathname);
        const body = pages[url.origin + url.pathname];
        if (body === undefined) return route.fulfill({ status: 200, contentType: 'text/html', body: 'Application submitted. Thank you!' });
        return route.fulfill({ status: 200, contentType: 'text/html', body });
      });
      const page = await context.newPage();
      return { page, close: async () => context.close() };
    },
  };
  return { launcher, requests };
}

function prepare(opts: {
  job?: Partial<JobPosting>;
  answers?: ScreeningAnswer[];
  withPdf?: boolean;
}) {
  const tracker = Tracker.open(':memory:');
  const job = makeJob({ source: 'lever', url: LEVER_BASE, company: 'Acme', ...opts.job });
  tracker.insertNew(job);
  for (const s of ['SCORED', 'TAILORED', 'QUEUED_REVIEW'] as const) tracker.transition(job.id, s);
  const outRoot = mkdtempSync(join(tmpdir(), 'jp-exec-'));
  mkdirSync(join(outRoot, job.id), { recursive: true });
  if (opts.withPdf !== false) writeFileSync(join(outRoot, job.id, 'resume.pdf'), '%PDF-1.4 fake');
  writeFileSync(join(outRoot, job.id, 'answers.json'), JSON.stringify(opts.answers ?? []));
  return { tracker, job, outRoot };
}

const notices: { level: string; msg: string }[] = [];
const notifier = { notify: (level: 'info' | 'warn', _id: string, msg: string) => void notices.push({ level, msg }) };

const run = (
  ctx: ReturnType<typeof prepare>,
  launcher: BrowserLauncher,
  over: { mode?: 'SUGGEST_ONLY' | 'AUTO_APPLY'; allow?: string[]; profile?: ReturnType<typeof testProfile> } = {},
): Promise<ApplyResult> =>
  applyToJob(ctx.job.id, {
    tracker: ctx.tracker,
    profile: over.profile ?? withContact(),
    mode: over.mode ?? 'SUGGEST_ONLY',
    approvals: { autoApplyPlatforms: over.allow ?? [], autoApplyCompanies: [] },
    logger: silentLogger,
    notifier,
    launcher,
    outRoot: ctx.outRoot,
    headless: true,
    humanPause: [0, 0],
  });

function withContact() {
  const p = testProfile();
  return {
    ...p,
    basics: {
      ...p.basics,
      fullName: 'Adriano José da Silva',
      email: 'adriano@example.com',
      phone: '+55 13 99999-0000',
      links: { linkedin: 'https://linkedin.com/in/x', github: 'https://github.com/adrianojosez' },
    },
  };
}

describe('executor — SUGGEST_ONLY', () => {
  it('preenche o formulário Lever e PARA antes do envio', async () => {
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    const r = await run(ctx, launcher);
    expect(r.outcome).toBe('FILLED_AWAITING_HUMAN');
    expect(r.filled).toEqual(expect.arrayContaining(['nome', 'email', 'telefone', 'linkedin', 'github', 'resume.pdf']));
    expect(requests.some((p) => p.endsWith('/thanks'))).toBe(false);
    expect(ctx.tracker.get(ctx.job.id)?.status).toBe('QUEUED_REVIEW');
    expect(ctx.tracker.events(ctx.job.id).some((e) => /aguardando envio humano/.test(e.reason ?? ''))).toBe(true);
  });

  it('AUTO_APPLY fora da allowlist também só preenche', async () => {
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    const r = await run(ctx, launcher, { mode: 'AUTO_APPLY', allow: [] });
    expect(r.outcome).toBe('FILLED_AWAITING_HUMAN');
    expect(requests.some((p) => p.endsWith('/thanks'))).toBe(false);
  });

  it('preenche Greenhouse (nome, sobrenome, e-mail, links e PDF)', async () => {
    const ctx = prepare({ job: { source: 'greenhouse', url: GH_URL } });
    const { launcher } = setup({ [GH_URL]: ghForm });
    const r = await run(ctx, launcher);
    expect(r.outcome).toBe('FILLED_AWAITING_HUMAN');
    expect(r.adapter).toBe('greenhouse');
    expect(r.filled).toEqual(expect.arrayContaining(['nome', 'sobrenome', 'email', 'resume.pdf', 'linkedin', 'github']));
  });
});

describe('executor — AUTO_APPLY autorizado', () => {
  it('envia, confirma e marca APPLIED com auditoria', async () => {
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    const r = await run(ctx, launcher, { mode: 'AUTO_APPLY', allow: ['lever'] });
    expect(r.outcome).toBe('SUBMITTED');
    expect(requests.some((p) => p.endsWith('/thanks'))).toBe(true);
    expect(ctx.tracker.get(ctx.job.id)?.status).toBe('APPLIED');
    expect(ctx.tracker.events(ctx.job.id).map((e) => e.toStatus)).toContain('APPLIED');
  });

  it('é idempotente: não candidata duas vezes', async () => {
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    await run(ctx, launcher, { mode: 'AUTO_APPLY', allow: ['lever'] });
    const before = requests.length;
    const r2 = await run(ctx, launcher, { mode: 'AUTO_APPLY', allow: ['lever'] });
    expect(r2.outcome).toBe('REFUSED');
    expect(requests.length).toBe(before); // nem abriu o navegador de novo
  });
});

describe('executor — pausas obrigatórias (nunca envia)', () => {
  const auto = { mode: 'AUTO_APPLY' as const, allow: ['lever'] };
  const submitted = (reqs: string[]) => reqs.some((p) => p.endsWith('/thanks'));

  it('CAPTCHA => PAUSED e notifica', async () => {
    notices.length = 0;
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm('<div class="h-captcha"></div>') });
    const r = await run(ctx, launcher, auto);
    expect(r.outcome).toBe('PAUSED');
    expect(r.blockers.map((b) => b.kind)).toContain('CAPTCHA');
    expect(submitted(requests)).toBe(false);
    expect(notices.some((n) => n.level === 'warn' && /CAPTCHA/.test(n.msg))).toBe(true);
    expect(ctx.tracker.get(ctx.job.id)?.status).toBe('QUEUED_REVIEW');
  });

  it('login obrigatório => PAUSED', async () => {
    const ctx = prepare({});
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: '<form><input type="password"></form>' });
    const r = await run(ctx, launcher, auto);
    expect(r.blockers.map((b) => b.kind)).toContain('LOGIN');
    expect(r.outcome).toBe('PAUSED');
    expect(submitted(requests)).toBe(false);
  });

  it('pergunta obrigatória NEEDS_HUMAN => PAUSED; com resposta no perfil => preenche', async () => {
    const extra = '<label for="s">Salary expectations</label><textarea id="s" required></textarea>';
    const needs: ScreeningAnswer[] = [{ question: 'sal', answer: null, status: 'NEEDS_HUMAN', sourceField: 'salaryExpectation' }];
    const c1 = prepare({ answers: needs });
    const s1 = setup({ [`${LEVER_BASE}/apply`]: leverForm(extra) });
    const r1 = await run(c1, s1.launcher, auto);
    expect(r1.outcome).toBe('PAUSED');
    expect(r1.blockers[0]).toMatchObject({ kind: 'NEEDS_HUMAN' });
    expect(r1.blockers[0]!.detail).toContain('Salary expectations');
    expect(submitted(s1.requests)).toBe(false);

    const answered: ScreeningAnswer[] = [{ question: 'sal', answer: 'A combinar', status: 'ANSWERED', sourceField: 'salaryExpectation' }];
    const c2 = prepare({ answers: answered });
    const s2 = setup({ [`${LEVER_BASE}/apply`]: leverForm(extra) });
    const r2 = await run(c2, s2.launcher, { mode: 'SUGGEST_ONLY' });
    expect(r2.outcome).toBe('FILLED_AWAITING_HUMAN');
    expect(r2.filled).toContain('resposta: Salary expectations');
  });

  it('pergunta de visto/autorização fora do Brasil SEMPRE pausa, mesmo havendo fato no perfil', async () => {
    const ctx = prepare({
      answers: [
        { question: 'v', answer: null, status: 'NEEDS_HUMAN', sourceField: 'workAuthorizationAbroad', note: 'Não confirmada' },
        { question: 'a', answer: 'Autorizado no Brasil', status: 'ANSWERED', sourceField: 'workAuthorization' },
      ],
    });
    const extra =
      '<label for="v">Are you legally authorized to work in the United States?</label><input id="v" required>' +
      '<label for="w">Do you require visa sponsorship?</label><input id="w" required>';
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm(extra) });
    const r = await run(ctx, launcher, auto);
    expect(r.outcome).toBe('PAUSED');
    expect(r.blockers[0]!.detail).toMatch(/United States/);
    expect(r.blockers[0]!.detail).toMatch(/visa sponsorship/);
    expect(r.filled.some((f) => f.startsWith('resposta:'))).toBe(false);
    expect(submitted(requests)).toBe(false);
  });

  it('pergunta genérica de autorização de trabalho continua usando o fato do Brasil', async () => {
    const ctx = prepare({
      answers: [{ question: 'a', answer: 'Autorizado no Brasil', status: 'ANSWERED', sourceField: 'workAuthorization' }],
    });
    const extra = '<label for="a">Are you authorized to work in this country?</label><input id="a" required>';
    const { launcher } = setup({ [`${LEVER_BASE}/apply`]: leverForm(extra) });
    const r = await run(ctx, launcher, { mode: 'SUGGEST_ONLY' });
    expect(r.outcome).toBe('FILLED_AWAITING_HUMAN');
  });

  it('campo obrigatório desconhecido nunca é chutado', async () => {
    const ctx = prepare({});
    const extra = '<label for="x">Why do you love llamas?</label><input id="x" required>';
    const { launcher, requests } = setup({ [`${LEVER_BASE}/apply`]: leverForm(extra) });
    const r = await run(ctx, launcher, auto);
    expect(r.outcome).toBe('PAUSED');
    expect(submitted(requests)).toBe(false);
  });

  it('e-mail ausente no perfil ou PDF ausente => PAUSED', async () => {
    const base = withContact();
    const noEmail = { ...base, basics: { ...base.basics, email: undefined } };
    const placeholder = { ...base, basics: { ...base.basics, email: '[PREENCHER]' } };
    const c0 = prepare({});
    const s0 = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    expect((await run(c0, s0.launcher, { ...auto, profile: placeholder })).outcome).toBe('PAUSED');
    expect(submitted(s0.requests)).toBe(false);
    const c1 = prepare({});
    const s1 = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    const r1 = await run(c1, s1.launcher, { ...auto, profile: noEmail });
    expect(r1.outcome).toBe('PAUSED');
    expect(r1.blockers.some((b) => /e-mail ausente/.test(b.detail))).toBe(true);

    const c2 = prepare({ withPdf: false });
    const s2 = setup({ [`${LEVER_BASE}/apply`]: leverForm() });
    const r2 = await run(c2, s2.launcher, auto);
    expect(r2.outcome).toBe('PAUSED');
    expect(r2.blockers.some((b) => /resume\.pdf/.test(b.detail))).toBe(true);
  });

  it('plataforma não suportada => fallback assistido, sem preencher', async () => {
    const ctx = prepare({ job: { source: 'remotive', url: 'https://remotive.com/remote-jobs/x/1' } });
    const { launcher } = setup({ 'https://remotive.com/remote-jobs/x/1': '<html><body>vaga</body></html>' });
    const r = await run(ctx, launcher, { mode: 'AUTO_APPLY', allow: ['remotive'] });
    expect(r.adapter).toBe('assisted');
    expect(r.outcome).toBe('PAUSED');
    expect(r.filled).toEqual([]);
    expect(ctx.tracker.get(ctx.job.id)?.status).toBe('QUEUED_REVIEW');
  });

  it('recusa vagas que não estão em QUEUED_REVIEW', async () => {
    const ctx = prepare({});
    ctx.tracker.transition(ctx.job.id, 'SKIPPED');
    const { launcher, requests } = setup({});
    const r = await run(ctx, launcher, auto);
    expect(r.outcome).toBe('REFUSED');
    expect(requests).toHaveLength(0);
  });
});
