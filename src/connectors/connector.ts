import type { Logger } from 'pino';
import type { HttpClient } from '../core/http';
import type { JobPosting, JobSource } from '../schemas/job-posting';

export interface ConnectorContext {
  http: HttpClient;
  logger: Logger;
  now: Date;
}

export interface Connector {
  readonly source: JobSource;
  /** Coleta e normaliza vagas. Falha em uma fonte/board não derruba as demais. */
  fetchJobs(ctx: ConnectorContext): Promise<JobPosting[]>;
}
