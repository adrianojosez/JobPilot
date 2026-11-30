import { describe, expect, it } from 'vitest';
import { decideSubmit } from '../../src/executor/policy';
import { pickAdapter } from '../../src/executor/adapters';
import { makeJob } from '../helpers';

const none = { autoApplyPlatforms: [], autoApplyCompanies: [] };

describe('política de envio (trava de segurança)', () => {
  const job = makeJob({ source: 'lever', company: 'Acme' });

  it('SUGGEST_ONLY nunca envia, mesmo com allowlist e aprovação humana', () => {
    const d = decideSubmit({ mode: 'SUGGEST_ONLY', approvals: { autoApplyPlatforms: ['lever'], autoApplyCompanies: [] }, job, humanApproved: true });
    expect(d.canSubmit).toBe(false);
  });

  it('AUTO_APPLY sem allowlist não envia', () => {
    expect(decideSubmit({ mode: 'AUTO_APPLY', approvals: none, job, humanApproved: true }).canSubmit).toBe(false);
  });

  it('AUTO_APPLY sem aprovação humana não envia', () => {
    const approvals = { autoApplyPlatforms: ['lever'], autoApplyCompanies: [] };
    expect(decideSubmit({ mode: 'AUTO_APPLY', approvals, job, humanApproved: false }).canSubmit).toBe(false);
  });

  it('AUTO_APPLY com plataforma OU empresa na allowlist e aprovação envia', () => {
    expect(decideSubmit({ mode: 'AUTO_APPLY', approvals: { autoApplyPlatforms: ['Lever'], autoApplyCompanies: [] }, job, humanApproved: true }).canSubmit).toBe(true);
    expect(decideSubmit({ mode: 'AUTO_APPLY', approvals: { autoApplyPlatforms: [], autoApplyCompanies: ['acme'] }, job, humanApproved: true }).canSubmit).toBe(true);
  });

  it('modo desconhecido é tratado como SUGGEST_ONLY', () => {
    const d = decideSubmit({ mode: 'qualquer' as never, approvals: { autoApplyPlatforms: ['lever'], autoApplyCompanies: [] }, job, humanApproved: true });
    expect(d.canSubmit).toBe(false);
  });
});

describe('seleção de adaptador', () => {
  it('escolhe por host e cai no fallback assistido', () => {
    expect(pickAdapter(makeJob({ url: 'https://boards.greenhouse.io/acme/jobs/1' })).id).toBe('greenhouse');
    expect(pickAdapter(makeJob({ url: 'https://jobs.lever.co/acme/1' })).id).toBe('lever');
    expect(pickAdapter(makeJob({ url: 'https://remotive.com/remote-jobs/x' })).id).toBe('assisted');
  });
});
