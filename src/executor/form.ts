import type { Locator, Page } from 'playwright';
import type { ScreeningAnswer } from '../tailoring/schemas';
import type { ApplyContext, Blocker } from './types';

const CAPTCHA_SELECTOR = [
  'iframe[src*="recaptcha"]',
  'iframe[src*="hcaptcha"]',
  'iframe[src*="turnstile"]',
  '.g-recaptcha',
  '.h-captcha',
  '.cf-turnstile',
].join(', ');

export async function detectBlockers(page: Page): Promise<Blocker[]> {
  const blockers: Blocker[] = [];
  if ((await page.locator(CAPTCHA_SELECTOR).count()) > 0) {
    blockers.push({ kind: 'CAPTCHA', detail: 'CAPTCHA detectado: resolva manualmente' });
  }
  const pwd = page.locator('input[type="password"]:visible');
  if ((await pwd.count()) > 0 || /\/(login|signin|sign-in|users\/sign_in)\b/i.test(new URL(page.url()).pathname)) {
    blockers.push({ kind: 'LOGIN', detail: 'login obrigatório: entre manualmente' });
  }
  return blockers;
}

async function usable(loc: Locator): Promise<boolean> {
  return (await loc.count()) > 0 && (await loc.first().isVisible().catch(() => false));
}

/** Preenche o primeiro seletor visível e vazio. Retorna se preencheu. */
export async function fillFirst(page: Page, selectors: string[], value: string | undefined): Promise<boolean> {
  if (!value) return false;
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (!(await usable(loc))) continue;
    if ((await loc.inputValue().catch(() => '')) !== '') return false;
    await loc.fill(value);
    return true;
  }
  return false;
}

export async function fillByLabel(page: Page, label: RegExp, value: string | undefined): Promise<boolean> {
  if (!value) return false;
  const loc = page.getByLabel(label).first();
  if (!(await usable(loc))) return false;
  if ((await loc.inputValue().catch(() => '')) !== '') return false;
  await loc.fill(value);
  return true;
}

export async function uploadResume(page: Page, selectors: string[], pdfPath: string | undefined): Promise<boolean> {
  if (!pdfPath) return false;
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) === 0) continue; // inputs de arquivo costumam ser ocultos
    await loc.setInputFiles(pdfPath);
    return true;
  }
  return false;
}

const TOPICS: { re: RegExp; field: string }[] = [
  { re: /sal[aá]ri|salary|compensation|pretens/i, field: 'salaryExpectation' },
  { re: /notice|aviso pr[eé]vio|start date|data de in[ií]cio|quando pode come/i, field: 'noticePeriod' },
  {
    // Confirmação legal fora do Brasil / visto: SEMPRE humano (nunca marca "autorizado" sozinho)
    re: /visa|sponsor|patrocin|work permit|permiss[aã]o de trabalho|outside (of )?(brazil|brasil)|fora do brasil|abroad|(authori[sz]ed|legally|right to work).*(united states|u.?s.?a?|uk|united kingdom|europe|eu|canada|portugal|germany|spain|mexico|argentina)/i,
    field: 'workAuthorizationAbroad',
  },
  { re: /authori[sz]|work permit|autoriza|legally|right to work/i, field: 'workAuthorization' },
  { re: /relocat|mudan[cç]a|mudar/i, field: 'relocation' },
  { re: /availab|disponibilidade/i, field: 'availability' },
  { re: /cnh|driver|habilita/i, field: 'driversLicense' },
];

async function labelOf(el: Locator): Promise<string> {
  return el.evaluate((n) => {
    const input = n as HTMLInputElement;
    const fromLabels = input.labels?.[0]?.textContent;
    const labelledBy = (input.getAttribute('aria-labelledby') ?? '')
      .split(/s+/)
      .map((i) => (i ? document.getElementById(i)?.textContent : ''))
      .join(' ')
      .trim();
    const id = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent : '';
    return (fromLabels || labelledBy || id || input.getAttribute('aria-label') || input.placeholder || input.name || '')
      .replace(/\s+/g, ' ')
      .trim();
  });
}

/**
 * Campos obrigatórios ainda vazios: responde os que casam com fatos do perfil
 * (answers.json). O resto vira blocker NEEDS_HUMAN — nunca chuta resposta.
 */
export async function resolveRequiredFields(
  page: Page,
  answers: ScreeningAnswer[],
  filled: string[],
): Promise<Blocker[]> {
  const blockers: Blocker[] = [];
  const byField = new Map(answers.map((a) => [a.sourceField, a]));
  const fields = page.locator(
    'input[required]:visible, textarea[required]:visible, select[required]:visible, [aria-required="true"]:visible',
  );
  const n = await fields.count();
  for (let i = 0; i < n; i++) {
    const el = fields.nth(i);
    const tag = await el.evaluate((x) => x.tagName.toLowerCase());
    const type = (await el.getAttribute('type')) ?? '';
    if (type === 'file' || type === 'hidden') continue;
    const checkable = type === 'checkbox' || type === 'radio';
    const value = checkable
      ? (await el.isChecked().catch(() => false)) ? 'x' : ''
      : await el.inputValue().catch(() => '');
    if (value) continue;

    const label = (await labelOf(el)) || `campo ${i + 1}`;
    const topic = TOPICS.find((t) => t.re.test(label));
    const answer = topic ? byField.get(topic.field) : undefined;
    if (answer?.status === 'ANSWERED' && answer.answer && (tag === 'input' || tag === 'textarea') && !checkable) {
      await el.fill(answer.answer);
      filled.push(`resposta: ${label}`);
    } else {
      blockers.push({ kind: 'NEEDS_HUMAN', detail: `pergunta obrigatória sem resposta: "${label}"` });
    }
  }
  return summarize(blockers);
}

/**
 * Agrupa as perguntas sem resposta em UM blocker legível (formulários reais têm dezenas de
 * campos obrigatórios; a lista crua tornava a mensagem ilegível).
 */
function summarize(blockers: Blocker[]): Blocker[] {
  const labels = blockers.map((b) => b.detail.match(/"(.*)"$/)?.[1] ?? b.detail);
  if (labels.length <= 1) return blockers;
  const named = [...new Set(labels.filter((l) => !/^campo d+$/.test(l)))];
  const unnamed = labels.length - labels.filter((l) => !/^campo d+$/.test(l)).length;
  const list = named.slice(0, 8).join(', ') + (named.length > 8 ? `, +${named.length - 8}` : '');
  return [
    {
      kind: 'NEEDS_HUMAN',
      detail: `${labels.length} campos obrigatórios sem resposta no perfil: ${list}${unnamed ? ` (+${unnamed} sem rótulo)` : ''}`,
    },
  ];
}

/** Preenchimento padrão de contato, comum às plataformas. */
export async function fillContactByLabel(page: Page, ctx: ApplyContext, filled: string[]): Promise<void> {
  const a = ctx.applicant;
  const steps: [RegExp, string | undefined, string][] = [
    [/linkedin/i, a.linkedin, 'linkedin'],
    [/github/i, a.github, 'github'],
    [/website|portf[oó]lio|site pessoal/i, a.website, 'website'],
  ];
  for (const [re, v, name] of steps) {
    if (await fillByLabel(page, re, v)) {
      filled.push(name);
      await ctx.pause();
    }
  }
}

export async function bodyText(page: Page): Promise<string> {
  return (await page.locator('body').innerText().catch(() => '')) ?? '';
}
