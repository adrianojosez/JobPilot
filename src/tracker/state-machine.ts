import type { JobStatus } from '../schemas/application-record';

const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  NEW: ['SCORED', 'SKIPPED', 'FAILED'],
  SCORED: ['TAILORED', 'SKIPPED', 'FAILED'],
  TAILORED: ['QUEUED_REVIEW', 'SKIPPED', 'FAILED'],
  QUEUED_REVIEW: ['APPLIED', 'SKIPPED', 'FAILED'],
  APPLIED: ['INTERVIEW', 'REJECTED'],
  INTERVIEW: ['REJECTED'],
  REJECTED: [],
  SKIPPED: ['NEW'], // reabrir manualmente
  FAILED: ['NEW', 'SKIPPED', 'SCORED'], // nova tentativa (SCORED = refazer o tailoring)
};

export class IllegalTransitionError extends Error {
  constructor(from: JobStatus, to: JobStatus) {
    super(`Transição ilegal: ${from} -> ${to}`);
  }
}

export const canTransition = (from: JobStatus, to: JobStatus) => TRANSITIONS[from].includes(to);

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}
