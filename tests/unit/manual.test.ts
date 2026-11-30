import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProfile } from '../../src/core/config';
import { exportPrompt, ImportError, importTailored } from '../../src/tailoring/manual';
import { Tracker } from '../../src/tracker/db';
import { makeJob } from '../helpers';

const profile = loadProfile('data/profile.json');

const resume = {
  language: 'en',
  summary: [{ text: 'Full stack developer working with React, TypeScript and Node.js on the TimeKeeping platform.', sourceIds: ['exp-3-b2'] }],
  experience: [{ id: 'exp-3', bullets: [{ text: 'Evolved the TimeKeeping platform on front-end and back-end with React, Angular and Node.js.', sourceIds: ['exp-3-b2'] }] }],
  skills: ['sk-1', 'sk-3'],
  projects: [],
};
const cover = {
  language: 'en',
  recruiterMessage: { text: 'I work with React and TypeScript and I am interested in this role.', sourceIds: ['exp-3-b2'] },
  paragraphs: [{ text: 'I worked on the TimeKeeping platform using Node.js and React.', sourceIds: ['exp-3-b2'] }],
};

function setup() {
  const tracker = Tracker.open(':memory:');
  const job = makeJob({ descriptionText: 'We need a full stack engineer for our team. You will work with React and Node.js every day with us.' });
  tracker.insertNew(job);
  tracker.transition(job.id, 'SCORED');
  return { tracker, job, outRoot: mkdtempSync(join(tmpdir(), 'jp-man-')) };
}

describe('export-prompt', () => {
  const { job } = setup();
  const prompt = exportPrompt(job, profile);

  it('inclui a vaga, os fatos do perfil com ids e as regras anti-alucinação', () => {
    expect(prompt).toContain(job.title);
    expect(prompt).toContain('every day with us');
    for (const id of ['exp-3-b2', 'proj-1', 'sk-1', 'lang-2', 'edu-1']) expect(prompt).toContain(`"${id}"`);
    expect(prompt).toContain('REGRAS INEGOCIÁVEIS');
    expect(prompt).toContain('sourceIds');
    expect(prompt).toContain('{"resume": {...}, "cover": {...}}');
  });

  it('não vaza contato nem links do candidato', () => {
    for (const secret of ['adrianojose.dev@gmail.com', '98124-2306', 'linkedin.com/in/adrianojosez', 'github.com/adrianojosez']) {
      expect(prompt).not.toContain(secret);
    }
  });
});

describe('import-tailored', () => {
  const raw = (o: unknown) => JSON.stringify(o);

  it('aprova, grava os documentos e leva a vaga para QUEUED_REVIEW', async () => {
    const { tracker, job, outRoot } = setup();
    const r = await importTailored({ jobId: job.id, raw: raw({ resume, cover }), tracker, profile, outRoot, pdf: false });
    expect(r.ok).toBe(true);
    for (const f of ['resume.md', 'resume.html', 'cover.md', 'recruiter-message.md', 'answers.json', 'audit.json']) {
      expect(existsSync(join(outRoot, job.id, f))).toBe(true);
    }
    expect(tracker.get(job.id)?.status).toBe('QUEUED_REVIEW');
    expect(tracker.events(job.id).map((e) => e.toStatus)).toEqual(['NEW', 'SCORED', 'TAILORED', 'QUEUED_REVIEW']);
  });

  it('aceita resposta do chat com cercas de markdown e texto em volta', async () => {
    const { tracker, job, outRoot } = setup();
    const text = `Claro! Aqui está:\n\`\`\`json\n${raw({ resume, cover })}\n\`\`\`\nEspero ajudar.`;
    const r = await importTailored({ jobId: job.id, raw: text, tracker, profile, outRoot, pdf: false });
    expect(r.ok).toBe(true);
  });

  it('reprova na trava: nada é gravado e o estado não muda', async () => {
    const { tracker, job, outRoot } = setup();
    const bad = { resume: { ...resume, summary: [{ text: '8 years of Kubernetes experience.', sourceIds: ['exp-3-b2'] }] }, cover };
    const r = await importTailored({ jobId: job.id, raw: raw(bad), tracker, profile, outRoot, pdf: false });
    expect(r.ok).toBe(false);
    expect(r.guard.resume.violations.join()).toMatch(/Kubernetes/);
    expect(existsSync(join(outRoot, job.id))).toBe(false);
    expect(tracker.get(job.id)?.status).toBe('SCORED');
  });

  it('rejeita JSON inválido, formato errado e vaga em estado incorreto', async () => {
    const { tracker, job, outRoot } = setup();
    const base = { jobId: job.id, tracker, profile, outRoot, pdf: false };
    await expect(importTailored({ ...base, raw: 'sem json' })).rejects.toBeInstanceOf(ImportError);
    await expect(importTailored({ ...base, raw: raw({ resume }) })).rejects.toThrow(/formato/);
    await expect(importTailored({ ...base, jobId: 'nao-existe', raw: raw({ resume, cover }) })).rejects.toThrow(/inexistente/);
    tracker.transition(job.id, 'SKIPPED');
    await expect(importTailored({ ...base, raw: raw({ resume, cover }) })).rejects.toThrow(/SCORED/);
  });
});
