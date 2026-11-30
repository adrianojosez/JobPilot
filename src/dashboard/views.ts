import type { JobStatus } from '../schemas/application-record';
import type { JobRow } from '../tracker/db';
import { canTransition } from '../tracker/state-machine';

export const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const STATUSES: JobStatus[] = [
  'NEW', 'SCORED', 'TAILORED', 'QUEUED_REVIEW', 'APPLIED', 'INTERVIEW', 'REJECTED', 'SKIPPED', 'FAILED',
];

export const CSS = `
*{box-sizing:border-box}body{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:0;background:#f5f6f8;color:#1c1f26}
header{background:#1c1f26;color:#fff;padding:10px 20px}header a{color:#fff;text-decoration:none;font-weight:600}
main{padding:16px 20px;max-width:1500px;margin:auto}.funnel{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.funnel a{background:#fff;border:1px solid #d9dce3;border-radius:8px;padding:8px 14px;text-decoration:none;color:inherit;min-width:110px}
.funnel a.on{border-color:#2f6fed;box-shadow:0 0 0 2px #2f6fed33}.funnel b{display:block;font-size:22px}
.funnel small{color:#5b6270;font-size:11px}table{width:100%;border-collapse:collapse;background:#fff;border-radius:8px;overflow:hidden}
th,td{padding:8px 10px;border-bottom:1px solid #eceef2;text-align:left;font-size:14px;vertical-align:top}th{background:#fafbfc}
.score{font-weight:700;border-radius:12px;padding:2px 9px;background:#e8f0ff}.pro{color:#13795b}.con{color:#b42318}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:1000px){.cols{grid-template-columns:1fr}}
.card{background:#fff;border:1px solid #d9dce3;border-radius:8px;padding:12px;margin-bottom:12px}.card h3{margin:0 0 8px;font-size:15px}
pre{white-space:pre-wrap;word-wrap:break-word;margin:0;font-family:inherit;font-size:13px;max-height:560px;overflow:auto}
iframe{width:100%;height:620px;border:1px solid #d9dce3;border-radius:6px;background:#fff}
button{border:0;border-radius:6px;padding:8px 14px;font-weight:600;cursor:pointer;margin-right:6px}
.ok{background:#13795b;color:#fff}.warn{background:#fdb022}.bad{background:#b42318;color:#fff}.neutral{background:#e4e7ec}
.alert{padding:8px 12px;border-radius:6px;margin-bottom:6px;font-size:13px}.alert.warn{background:#fff4d6}.alert.info{background:#e6f4ea}
.human{background:#fff4d6;padding:2px 6px;border-radius:4px}.muted{color:#5b6270;font-size:12px}
`;

/** Rótulos exibidos na UI. Os valores originais (enum) seguem inalterados em URLs, banco e API. */
export const STATUS_LABEL: Record<string, string> = {
  NEW: 'Nova',
  SCORED: 'Pontuada',
  TAILORED: 'Currículo gerado',
  QUEUED_REVIEW: 'Em revisão',
  APPLIED: 'Aplicada',
  INTERVIEW: 'Entrevista',
  REJECTED: 'Rejeitada',
  SKIPPED: 'Pulada',
  FAILED: 'Falhou',
};
const EMPLOYMENT_LABEL: Record<string, string> = {
  CLT: 'CLT',
  PJ: 'PJ',
  international_contract: 'Contrato internacional',
  internship: 'Estágio',
  other: 'Outro',
  unknown: 'Não informado',
};
const WORKMODE_LABEL: Record<string, string> = {
  remote: 'Remoto',
  hybrid: 'Híbrido',
  onsite: 'Presencial',
  unknown: 'Não informado',
};
export const statusLabel = (s: string) => STATUS_LABEL[s] ?? s;
export const employmentLabel = (s: string) => EMPLOYMENT_LABEL[s] ?? s;
export const workModeLabel = (s: string) => WORKMODE_LABEL[s] ?? s;

export function layout(title: string, body: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="htmx-config" content='{"responseHandling":[{"code":"204","swap":false},{"code":"[23]..","swap":true},{"code":"[45]..","swap":true,"error":true}]}'>
<title>${esc(title)} — JobPilot</title><style>${CSS}</style><script src="/static/htmx.min.js"></script></head>
<body><header><a href="/">JobPilot</a></header><main>${body}</main></body></html>`;
}

export function funnel(counts: Record<string, number>, active: string): string {
  return `<div class="funnel">${STATUSES.map(
    (s) =>
      `<a href="/?status=${s}" class="${s === active ? 'on' : ''}" title="${s}"><small>${esc(statusLabel(s))}</small><b>${counts[s] ?? 0}</b></a>`,
  ).join('')}</div>`;
}

export function alertsFragment(items: { level: string; jobId: string; message: string; ts: string }[]): string {
  if (!items.length) return '<div class="muted">Sem alertas do executor.</div>';
  return items
    .map(
      (a) =>
        `<div class="alert ${a.level === 'warn' ? 'warn' : 'info'}"><a href="/jobs/${esc(a.jobId)}">${esc(a.message)}</a> <span class="muted">${esc(a.ts)}</span></div>`,
    )
    .join('');
}

export function jobTable(rows: JobRow[]): string {
  if (!rows.length) return '<p class="muted">Nenhuma vaga neste status.</p>';
  return `<table><tr><th>Pontuação</th><th>Empresa / Cargo</th><th>Regime / Modalidade</th><th>Prós e contras</th><th></th></tr>${rows
    .map((r) => {
      const p = r.posting;
      const d = r.scoreDetail;
      return `<tr><td><span class="score">${r.score ?? '—'}</span></td>
<td><b>${esc(p.company)}</b><br>${esc(p.title)}<br><span class="muted">${esc(p.source)} · ${esc(p.location ?? '')}</span></td>
<td>${esc(employmentLabel(p.employmentType))} / ${esc(workModeLabel(p.workMode))}</td>
<td>${(d?.pros ?? []).slice(0, 3).map((x) => `<div class="pro">+ ${esc(x)}</div>`).join('')}${(d?.cons ?? []).slice(0, 3).map((x) => `<div class="con">− ${esc(x)}</div>`).join('')}</td>
<td><a href="/jobs/${esc(r.id)}">Inspecionar →</a></td></tr>`;
    })
    .join('')}</table>`;
}

interface ActionDef {
  path: string;
  label: string;
  to: JobStatus | null;
  cls: string;
  confirm?: string;
}
const ACTIONS: ActionDef[] = [
  { path: 'approve', label: 'Aprovar e disparar candidatura', to: null, cls: 'ok', confirm: 'Abrir o formulário e preencher a candidatura?' },
  { path: 'applied', label: 'Marcar como aplicada', to: 'APPLIED', cls: 'neutral' },
  { path: 'interview', label: 'Entrevista', to: 'INTERVIEW', cls: 'ok' },
  { path: 'rejected', label: 'Rejeitada', to: 'REJECTED', cls: 'bad' },
  { path: 'skip', label: 'Pular vaga', to: 'SKIPPED', cls: 'warn' },
];

export function actionsFragment(row: JobRow, opts: { running: boolean; message?: string }): string {
  const buttons = ACTIONS.filter((a) =>
    a.path === 'approve' ? row.status === 'QUEUED_REVIEW' : a.to && canTransition(row.status, a.to),
  )
    .map(
      (a) =>
        `<button class="${a.cls}" hx-post="/jobs/${esc(row.id)}/${a.path}" hx-target="#actions" hx-swap="outerHTML"${a.confirm ? ` hx-confirm="${esc(a.confirm)}"` : ''}${opts.running ? ' disabled' : ''}>${esc(a.label)}</button>`,
    )
    .join('');
  return `<div id="actions" hx-get="/jobs/${esc(row.id)}/actions" hx-trigger="every 4s" hx-swap="outerHTML">
<div><b>Situação:</b> <span title="${esc(row.status)}">${esc(statusLabel(row.status))}</span>${opts.running ? ' — <i>executor em andamento (veja a janela do navegador)</i>' : ''}</div>
${opts.message ? `<div class="alert warn">${esc(opts.message)}</div>` : ''}
<p>${buttons || '<span class="muted">Sem ações disponíveis neste status.</span>'}</p></div>`;
}

export function eventsTable(events: { ts: string; fromStatus: string | null; toStatus: string; reason: string | null }[]): string {
  return `<table><tr><th>Quando</th><th>Transição</th><th>Motivo</th></tr>${events
    .map(
      (e) =>
        `<tr><td class="muted">${esc(e.ts)}</td><td title="${esc(e.fromStatus ?? '')} → ${esc(e.toStatus)}">${esc(e.fromStatus ? statusLabel(e.fromStatus) : '∅')} → ${esc(statusLabel(e.toStatus))}</td><td>${esc(e.reason ?? '')}</td></tr>`,
    )
    .join('')}</table>`;
}
