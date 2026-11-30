import type { Page } from 'playwright';
import type { JobPosting } from '../schemas/job-posting';
import {
  bodyText,
  detectBlockers,
  fillContactByLabel,
  fillFirst,
  resolveRequiredFields,
  uploadResume,
} from './form';
import type { ApplyContext, Blocker, FillResult, PlatformAdapter } from './types';

const hostOf = (job: JobPosting) => {
  try {
    return new URL(job.applyUrl ?? job.url).hostname;
  } catch {
    return '';
  }
};

const THANKS = /thank you|thanks for applying|application (has been )?(submitted|received)|obrigad[oa]|candidatura (enviada|recebida)/i;

async function finish(page: Page, ctx: ApplyContext, filled: string[], extra: Blocker[]): Promise<FillResult> {
  const blockers = [...extra, ...(await detectBlockers(page))];
  if (!ctx.resumePdfPath) blockers.push({ kind: 'MANUAL', detail: 'resume.pdf não encontrado: gere com `tailor`' });
  if (!ctx.applicant.email) blockers.push({ kind: 'NEEDS_HUMAN', detail: 'e-mail ausente em data/profile.json' });
  blockers.push(...(await resolveRequiredFields(page, ctx.answers, filled)));
  return { filled, blockers };
}

export const greenhouseAdapter: PlatformAdapter = {
  id: 'greenhouse',
  supports: (job) => /greenhouse\.io$/i.test(hostOf(job)),
  formUrl: (job) => job.applyUrl ?? job.url,
  async fill(page, ctx) {
    const a = ctx.applicant;
    const filled: string[] = [];
    const early = await detectBlockers(page);
    if (early.some((b) => b.kind === 'LOGIN' || b.kind === 'CAPTCHA')) return { filled, blockers: early };
    const steps: [string, () => Promise<boolean>][] = [
      ['nome', () => fillFirst(page, ['#first_name', 'input[name="first_name"]'], a.firstName)],
      ['sobrenome', () => fillFirst(page, ['#last_name', 'input[name="last_name"]'], a.lastName)],
      ['email', () => fillFirst(page, ['#email', 'input[name="email"]', 'input[type="email"]'], a.email)],
      ['telefone', () => fillFirst(page, ['#phone', 'input[name="phone"]', 'input[type="tel"]'], a.phone)],
      [
        'resume.pdf',
        () =>
          uploadResume(
            page,
            ['#resume_fieldset input[type="file"]', 'input[type="file"][id*="resume" i]', 'input[type="file"]'],
            ctx.resumePdfPath,
          ),
      ],
    ];
    for (const [name, run] of steps) {
      if (await run()) {
        filled.push(name);
        await ctx.pause();
      }
    }
    await fillContactByLabel(page, ctx, filled);
    return finish(page, ctx, filled, []);
  },
  async submit(page) {
    await page.locator('#submit_app, button[type="submit"], input[type="submit"]').first().click();
  },
  async confirmed(page) {
    await page.waitForLoadState('load').catch(() => undefined);
    return /confirmation|thanks/i.test(page.url()) || THANKS.test(await bodyText(page));
  },
};

export const leverAdapter: PlatformAdapter = {
  id: 'lever',
  supports: (job) => /(^|\.)lever\.co$/i.test(hostOf(job)),
  formUrl: (job) => {
    const u = job.applyUrl ?? job.url;
    return /\/apply\/?$/.test(u) ? u : u.replace(/\/$/, '') + '/apply';
  },
  async fill(page, ctx) {
    const a = ctx.applicant;
    const filled: string[] = [];
    const early = await detectBlockers(page);
    if (early.some((b) => b.kind === 'LOGIN')) return { filled, blockers: early };
    const steps: [string, () => Promise<boolean>][] = [
      ['nome', () => fillFirst(page, ['input[name="name"]'], a.fullName)],
      ['email', () => fillFirst(page, ['input[name="email"]'], a.email)],
      ['telefone', () => fillFirst(page, ['input[name="phone"]'], a.phone)],
      ['empresa atual', () => fillFirst(page, ['input[name="org"]'], a.currentCompany)],
      ['linkedin', () => fillFirst(page, ['input[name="urls[LinkedIn]"]'], a.linkedin)],
      ['github', () => fillFirst(page, ['input[name="urls[GitHub]"]'], a.github)],
      ['portfolio', () => fillFirst(page, ['input[name="urls[Portfolio]"]'], a.website)],
      [
        'resume.pdf',
        () => uploadResume(page, ['input[name="resume"]', 'input[type="file"]'], ctx.resumePdfPath),
      ],
    ];
    for (const [name, run] of steps) {
      if (await run()) {
        filled.push(name);
        await ctx.pause();
      }
    }
    return finish(page, ctx, filled, []);
  },
  async submit(page) {
    await page.locator('#btn-submit, button[type="submit"], input[type="submit"]').first().click();
  },
  async confirmed(page) {
    await page.waitForLoadState('load').catch(() => undefined);
    return /\/thanks/i.test(page.url()) || THANKS.test(await bodyText(page));
  },
};

/** Fallback seguro: só abre a vaga para candidatura assistida; nunca preenche nem envia. */
export const fallbackAdapter: PlatformAdapter = {
  id: 'assisted',
  supports: () => true,
  formUrl: (job) => job.applyUrl ?? job.url,
  async fill() {
    return {
      filled: [],
      blockers: [{ kind: 'MANUAL', detail: 'formulário não suportado: candidatura assistida (preencha manualmente)' }],
    };
  },
  async submit() {
    throw new Error('fallback nunca envia');
  },
  async confirmed() {
    return false;
  },
};

const ADAPTERS = [greenhouseAdapter, leverAdapter];
export const pickAdapter = (job: JobPosting): PlatformAdapter =>
  ADAPTERS.find((a) => a.supports(job)) ?? fallbackAdapter;
