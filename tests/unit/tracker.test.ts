import { describe, expect, it } from 'vitest';
import type { Connector } from '../../src/connectors/connector';
import { HttpClient } from '../../src/core/http';
import { runPipeline } from '../../src/pipeline/run';
import { Tracker } from '../../src/tracker/db';
import { IllegalTransitionError, canTransition } from '../../src/tracker/state-machine';
import { NOW, makeJob, silentLogger, testConfig, testProfile } from '../helpers';

describe('máquina de estados', () => {
  it('permite o caminho feliz e bloqueia atalhos', () => {
    expect(canTransition('NEW', 'SCORED')).toBe(true);
    expect(canTransition('QUEUED_REVIEW', 'APPLIED')).toBe(true);
    expect(canTransition('NEW', 'APPLIED')).toBe(false);
    expect(canTransition('SCORED', 'APPLIED')).toBe(false);
  });
  it('APPLIED nunca volta para fila', () => {
    expect(canTransition('APPLIED', 'NEW')).toBe(false);
    expect(canTransition('APPLIED', 'QUEUED_REVIEW')).toBe(false);
  });
});

describe('Tracker (SQLite)', () => {
  it('insere NEW, registra eventos e rejeita transição ilegal', () => {
    const t = Tracker.open(':memory:');
    const job = makeJob();
    expect(t.insertNew(job, 'run1', NOW)).toBe(true);
    t.transition(job.id, 'SCORED', { runId: 'run1', now: NOW });
    expect(() => t.transition(job.id, 'APPLIED')).toThrow(IllegalTransitionError);
    expect(t.get(job.id)?.status).toBe('SCORED');
    expect(t.events(job.id).map((e) => e.toStatus)).toEqual(['NEW', 'SCORED']);
  });

  it('é idempotente: mesma vaga (URL ou conteúdo) não entra duas vezes', () => {
    const t = Tracker.open(':memory:');
    expect(t.insertNew(makeJob(), 'r', NOW)).toBe(true);
    expect(t.insertNew(makeJob(), 'r', NOW)).toBe(false);
    expect(t.insertNew(makeJob({ url: 'https://other.com/x' }), 'r', NOW)).toBe(false);
    expect(t.list()).toHaveLength(1);
  });
});

describe('pipeline', () => {
  const fake = (jobs = [
    makeJob(),
    makeJob({ url: 'https://example.com/jobs/2', title: 'Senior Sales Manager', company: 'B' }),
    makeJob({ url: 'https://example.com/jobs/3', title: 'Tech Lead', company: 'C', location: 'USA Only' }),
  ]): Connector => ({ source: 'greenhouse', fetchJobs: async () => jobs });

  const run = (tracker: Tracker, connectors: Connector[]) =>
    runPipeline({
      connectors,
      ctx: { http: new HttpClient(testConfig().http, silentLogger), logger: silentLogger, now: NOW },
      profile: testProfile(),
      config: testConfig(),
      tracker,
      logger: silentLogger,
    });

  it('pontua as aderentes e descarta as demais, com motivo', async () => {
    const t = Tracker.open(':memory:');
    const s = await run(t, [fake()]);
    expect(s).toMatchObject({ fetched: 3, scored: 1, skipped: 2 });
    const skipped = t.list(['SKIPPED']);
    expect(skipped.every((r) => (r.eliminatedBy ?? []).length > 0)).toBe(true);
    expect(t.list(['SCORED'])[0]?.scoreDetail?.pros.length).toBeGreaterThan(0);
  });

  it('segunda execução não reprocessa nada', async () => {
    const t = Tracker.open(':memory:');
    await run(t, [fake()]);
    const s2 = await run(t, [fake()]);
    expect(s2).toMatchObject({ scored: 0, skipped: 0, duplicates: 3 });
    expect(t.list()).toHaveLength(3);
  });

  it('uma fonte quebrada não derruba as outras', async () => {
    const t = Tracker.open(':memory:');
    const broken: Connector = { source: 'lever', fetchJobs: async () => { throw new Error('boom'); } };
    const s = await run(t, [broken, fake()]);
    expect(s.failedSources).toBe(1);
    expect(s.scored).toBe(1);
  });
});

import { isInfraFailure, tailorScored } from '../../src/pipeline/tailor-step';
import type { LlmClient } from '../../src/tailoring/llm-client';
import { loadProfile } from '../../src/core/config';

describe('tailoring: falha do LLM não derruba a vaga', () => {
  it('classifica erros do provedor x reprovações da trava', () => {
    expect(isInfraFailure(['erro ao gerar/parsear: ApiError: {"error":{"code":404,"message":"model"}}'])).toBe(true);
    expect(isInfraFailure(['erro ao gerar/parsear: ApiError: {"error":{"code":503}}'])).toBe(true);
    expect(isInfraFailure(['summary[0]: tecnologia "Rust" não está nas fontes citadas'])).toBe(false);
    expect(isInfraFailure([])).toBe(false);
  });

  it('modelo indisponível: vaga continua SCORED, evento registrado, lote interrompido', async () => {
    const t = Tracker.open(':memory:');
    const a = makeJob();
    const b = makeJob({ url: 'https://example.com/jobs/2', company: 'B' });
    for (const j of [a, b]) {
      t.insertNew(j);
      t.transition(j.id, 'SCORED');
    }
    const llm: LlmClient = {
      complete: async () => {
        throw new Error('ApiError: {"error":{"code":404,"message":"model no longer available"}}');
      },
    };
    const s = await tailorScored({ tracker: t, profile: loadProfile('data/profile.json'), llm, logger: silentLogger, pdf: false });
    expect(s).toMatchObject({ queued: 0, failed: 0, deferred: 1 });
    expect(t.list(['SCORED'])).toHaveLength(2);
    expect(t.list(['FAILED'])).toHaveLength(0);
    expect(t.events(a.id).concat(t.events(b.id)).some((e) => /tailoring adiado/.test(e.reason ?? ''))).toBe(true);
  });

  it('FAILED pode voltar para SCORED para refazer o tailoring', () => {
    expect(canTransition('FAILED', 'SCORED')).toBe(true);
    expect(canTransition('APPLIED', 'SCORED')).toBe(false);
  });
});
