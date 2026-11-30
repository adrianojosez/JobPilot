import Database from 'better-sqlite3';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { JobPosting } from '../schemas/job-posting';
import type { JobStatus, ScoreBreakdown } from '../schemas/application-record';
import { assertTransition } from './state-machine';

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    dedupeKey: text('dedupe_key').notNull(),
    contentKey: text('content_key').notNull(),
    status: text('status').$type<JobStatus>().notNull(),
    posting: text('posting', { mode: 'json' }).$type<JobPosting>().notNull(),
    score: integer('score'),
    scoreDetail: text('score_detail', { mode: 'json' }).$type<ScoreBreakdown>(),
    eliminatedBy: text('eliminated_by', { mode: 'json' }).$type<string[]>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('jobs_dedupe_key').on(t.dedupeKey),
    uniqueIndex('jobs_content_key').on(t.contentKey),
    index('jobs_status').on(t.status),
  ],
);

export const jobEvents = sqliteTable('job_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  jobId: text('job_id').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  reason: text('reason'),
  runId: text('run_id'),
  ts: text('ts').notNull(),
});

const DDL = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, dedupe_key TEXT NOT NULL, content_key TEXT NOT NULL, status TEXT NOT NULL,
  posting TEXT NOT NULL, score INTEGER, score_detail TEXT, eliminated_by TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_dedupe_key ON jobs(dedupe_key);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_content_key ON jobs(content_key);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);
CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, from_status TEXT,
  to_status TEXT NOT NULL, reason TEXT, run_id TEXT, ts TEXT NOT NULL
);
`;

export type JobRow = typeof jobs.$inferSelect;

export class Tracker {
  private db;
  constructor(private sqlite: Database.Database) {
    sqlite.pragma('journal_mode = WAL');
    sqlite.exec(DDL);
    this.db = drizzle(sqlite);
  }

  static open(path: string): Tracker {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    return new Tracker(new Database(path));
  }

  close() {
    this.sqlite.close();
  }

  /** Chaves já conhecidas, para dedupe cross-run (idempotência). */
  knownKeys(): { urlKeys: Set<string>; contentKeys: Set<string> } {
    const rows = this.db.select({ d: jobs.dedupeKey, c: jobs.contentKey }).from(jobs).all();
    return { urlKeys: new Set(rows.map((r) => r.d)), contentKeys: new Set(rows.map((r) => r.c)) };
  }

  /** Insere como NEW. Retorna false se já existe (constraint única) — nunca duplica. */
  insertNew(job: JobPosting, runId?: string, now = new Date()): boolean {
    const ts = now.toISOString();
    const res = this.db
      .insert(jobs)
      .values({
        id: job.id,
        dedupeKey: job.dedupeKey,
        contentKey: job.contentKey,
        status: 'NEW',
        posting: job,
        createdAt: ts,
        updatedAt: ts,
      })
      .onConflictDoNothing()
      .run();
    if (res.changes === 0) return false;
    this.db.insert(jobEvents).values({ jobId: job.id, toStatus: 'NEW', runId, ts }).run();
    return true;
  }

  transition(
    jobId: string,
    to: JobStatus,
    opts: {
      reason?: string;
      runId?: string;
      score?: ScoreBreakdown;
      eliminatedBy?: string[];
      now?: Date;
    } = {},
  ): void {
    const ts = (opts.now ?? new Date()).toISOString();
    this.sqlite.transaction(() => {
      const row = this.db.select().from(jobs).where(eq(jobs.id, jobId)).get();
      if (!row) throw new Error(`vaga inexistente: ${jobId}`);
      assertTransition(row.status, to);
      this.db
        .update(jobs)
        .set({
          status: to,
          updatedAt: ts,
          ...(opts.score && { score: opts.score.score, scoreDetail: opts.score }),
          ...(opts.eliminatedBy && { eliminatedBy: opts.eliminatedBy }),
        })
        .where(eq(jobs.id, jobId))
        .run();
      this.db
        .insert(jobEvents)
        .values({ jobId, fromStatus: row.status, toStatus: to, reason: opts.reason, runId: opts.runId, ts })
        .run();
    })();
  }

  /** Evento de auditoria sem mudança de estado (ex.: executor pausado por CAPTCHA). */
  note(jobId: string, reason: string, opts: { runId?: string; now?: Date } = {}): void {
    const row = this.get(jobId);
    if (!row) throw new Error(`vaga inexistente: ${jobId}`);
    this.db
      .insert(jobEvents)
      .values({
        jobId,
        fromStatus: row.status,
        toStatus: row.status,
        reason,
        runId: opts.runId,
        ts: (opts.now ?? new Date()).toISOString(),
      })
      .run();
  }

  /** Atualiza a nota sem mudar o estado (reavaliação), com evento de auditoria. */
  updateScore(jobId: string, score: ScoreBreakdown, reason: string, now = new Date()): void {
    const row = this.get(jobId);
    if (!row) throw new Error(`vaga inexistente: ${jobId}`);
    this.db
      .update(jobs)
      .set({ score: score.score, scoreDetail: score, updatedAt: now.toISOString() })
      .where(eq(jobs.id, jobId))
      .run();
    this.note(jobId, `${reason}: nota ${row.score ?? '—'} → ${score.score}`, { now });
  }

  get(jobId: string): JobRow | undefined {
    return this.db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  }

  list(statuses?: JobStatus[]): JobRow[] {
    const q = this.db.select().from(jobs);
    return (statuses?.length ? q.where(inArray(jobs.status, statuses)) : q)
      .orderBy(desc(jobs.score), desc(jobs.createdAt))
      .all();
  }

  events(jobId: string) {
    return this.db.select().from(jobEvents).where(eq(jobEvents.jobId, jobId)).all();
  }

  countByStatus(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of this.db.select({ s: jobs.status }).from(jobs).all()) out[r.s] = (out[r.s] ?? 0) + 1;
    return out;
  }

  hasKeys(dedupeKey: string, contentKey: string): boolean {
    return !!this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(or(and(eq(jobs.dedupeKey, dedupeKey)), eq(jobs.contentKey, contentKey)))
      .get();
  }
}
