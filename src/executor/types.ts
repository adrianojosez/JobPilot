import type { Page } from 'playwright';
import type { ScreeningAnswer } from '../tailoring/schemas';
import type { JobPosting } from '../schemas/job-posting';

export type BlockerKind = 'CAPTCHA' | 'LOGIN' | 'NEEDS_HUMAN' | 'MANUAL';

export interface Blocker {
  kind: BlockerKind;
  detail: string;
}

export interface Applicant {
  firstName: string;
  lastName: string;
  fullName: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  github?: string;
  website?: string;
  currentCompany?: string;
}

export interface ApplyContext {
  job: JobPosting;
  applicant: Applicant;
  resumePdfPath?: string;
  answers: ScreeningAnswer[];
  /** pausa humanizada entre campos (ms); 0 nos testes */
  pause: () => Promise<void>;
}

export interface FillResult {
  filled: string[];
  blockers: Blocker[];
}

export interface PlatformAdapter {
  readonly id: string;
  /** Falso => fallback seguro (abrir URL para candidatura assistida). */
  supports(job: JobPosting): boolean;
  /** URL do formulário de candidatura. */
  formUrl(job: JobPosting): string;
  /** Preenche; NUNCA envia. */
  fill(page: Page, ctx: ApplyContext): Promise<FillResult>;
  /** Clica no envio final. Só o runner chama, após a política autorizar. */
  submit(page: Page): Promise<void>;
  /** Detecta a página de confirmação após o envio. */
  confirmed(page: Page): Promise<boolean>;
}

export interface BrowserSession {
  page: Page;
  close(): Promise<void>;
}

export interface BrowserLauncher {
  launch(opts: { headless: boolean }): Promise<BrowserSession>;
}

export interface Notifier {
  notify(level: 'info' | 'warn', jobId: string, message: string): void;
}
