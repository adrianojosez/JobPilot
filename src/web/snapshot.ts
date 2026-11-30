import { CSS, employmentLabel, esc, STATUSES, statusLabel, workModeLabel } from '../dashboard/views';
import type { JobStatus } from '../schemas/application-record';
import type { JobRow, Tracker } from '../tracker/db';

/**
 * Snapshot ESTÁTICO e SOMENTE LEITURA do funil, para hospedar no Netlify.
 *
 * Privacidade (regras deste módulo):
 *  - NUNCA inclui: contato/perfil, currículo, cover letter, respostas de triagem, `output/`, banco,
 *    nem caminhos de arquivos locais. Só dados da própria vaga + nota + histórico de estados.
 *  - Sem JavaScript, sem HTMX, sem formulários: não existe ação nenhuma na versão web.
 *  - Vagas SKIPPED só entram na contagem (milhares, sem valor de revisão).
 */

const LISTED: JobStatus[] = ['QUEUED_REVIEW', 'SCORED', 'TAILORED', 'APPLIED', 'INTERVIEW', 'REJECTED', 'FAILED', 'NEW'];
const MAX_PER_STATUS = 200;

/** Remove caminhos locais e e-mails/telefones de textos livres de eventos. */
export function sanitizeReason(reason: string | null): string {
  return (reason ?? '')
    .replace(/(?:[A-Za-z]:)?[\\/]?output[\\/][\w-]+/gi, 'output/…')
    .replace(/[A-Za-z]:\\[^\s|;]+/g, '…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-mail omitido]')
    .replace(/\+?\d[\d\s().-]{8,}\d/g, '[número omitido]')
    .slice(0, 400);
}

const SAFE_URL = /^https?:\/\//i;

function page(title: string, body: string, generatedAt: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>${esc(title)} — JobPilot (somente leitura)</title><style>${CSS}</style></head>
<body><header><a href="/index.html">JobPilot</a> <span class="muted" style="color:#c9cdd6">· versão web somente leitura</span></header>
<main><div class="alert info">Snapshot de ${esc(generatedAt)}. Aprovar, pular e candidatar só no dashboard local (<code>npm run jobpilot -- dashboard</code>).</div>${body}</main></body></html>`;
}

function listTable(rows: JobRow[]): string {
  return `<table><tr><th>Pontuação</th><th>Empresa / Cargo</th><th>Regime / Modalidade</th><th>Prós e contras</th><th></th></tr>${rows
    .map((r) => {
      const p = r.posting;
      const d = r.scoreDetail;
      return `<tr><td><span class="score">${r.score ?? '—'}</span></td>
<td><b>${esc(p.company)}</b><br>${esc(p.title)}<br><span class="muted">${esc(p.source)} · ${esc(p.location ?? '')}</span></td>
<td>${esc(employmentLabel(p.employmentType))} / ${esc(workModeLabel(p.workMode))}</td>
<td>${(d?.pros ?? []).slice(0, 3).map((x) => `<div class="pro">+ ${esc(x)}</div>`).join('')}${(d?.cons ?? []).slice(0, 3).map((x) => `<div class="con">− ${esc(x)}</div>`).join('')}</td>
<td><a href="/jobs/${esc(r.id)}.html">Detalhes →</a></td></tr>`;
    })
    .join('')}</table>`;
}

function detailPage(row: JobRow, events: ReturnType<Tracker['events']>, generatedAt: string): string {
  const p = row.posting;
  const d = row.scoreDetail;
  const url = SAFE_URL.test(p.url) ? p.url : '#';
  const body = `<p><a href="/index.html">← voltar</a></p>
<div class="card"><b>Situação:</b> <span title="${esc(row.status)}">${esc(statusLabel(row.status))}</span></div>
<div class="cols"><div>
<div class="card"><h3>Vaga original</h3>
<p><b>${esc(p.company)}</b> — ${esc(p.title)}<br><span class="muted">${esc(p.source)} · ${esc(p.location ?? '')} · ${esc(employmentLabel(p.employmentType))} / ${esc(workModeLabel(p.workMode))}</span><br>
<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir vaga original ↗</a></p>
<pre>${esc(p.descriptionText)}</pre></div></div>
<div><div class="card"><h3>Pontuação ${row.score ?? '—'}</h3>
${(d?.pros ?? []).map((x) => `<div class="pro">+ ${esc(x)}</div>`).join('')}${(d?.cons ?? []).map((x) => `<div class="con">− ${esc(x)}</div>`).join('')}</div>
<div class="card"><h3>Histórico de eventos</h3><table><tr><th>Quando</th><th>Transição</th><th>Motivo</th></tr>${events
    .map(
      (e) =>
        `<tr><td class="muted">${esc(e.ts)}</td><td>${esc(e.fromStatus ? statusLabel(e.fromStatus) : '∅')} → ${esc(statusLabel(e.toStatus))}</td><td>${esc(sanitizeReason(e.reason))}</td></tr>`,
    )
    .join('')}</table></div></div></div>`;
  return page(`${p.company} — ${p.title}`, body, generatedAt);
}

/** Retorna caminho relativo -> conteúdo. */
export function buildSnapshot(tracker: Tracker, now = new Date()): Map<string, string> {
  const generatedAt = now.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const files = new Map<string, string>();
  const counts = tracker.countByStatus();

  const funnel = `<div class="funnel">${STATUSES.map(
    (s) => `<span class="funnel-item" style="background:#fff;border:1px solid #d9dce3;border-radius:8px;padding:8px 14px;min-width:110px" title="${s}"><small style="color:#5b6270;font-size:11px;display:block">${esc(statusLabel(s))}</small><b style="font-size:22px">${counts[s] ?? 0}</b></span>`,
  ).join('')}</div>`;

  const sections: string[] = [];
  for (const status of LISTED) {
    const rows = tracker.list([status]);
    if (!rows.length) continue;
    sections.push(`<h2>${esc(statusLabel(status))} (${rows.length})</h2>${listTable(rows.slice(0, MAX_PER_STATUS))}`);
    for (const row of rows.slice(0, MAX_PER_STATUS)) {
      files.set(`jobs/${row.id}.html`, detailPage(row, tracker.events(row.id), generatedAt));
    }
  }
  const skipped = counts.SKIPPED ?? 0;
  files.set(
    'index.html',
    page(
      'Funil',
      `${funnel}${sections.join('') || '<p class="muted">Nenhuma vaga para revisar.</p>'}${skipped ? `<p class="muted">${skipped} vagas descartadas pelos filtros não são listadas.</p>` : ''}`,
      generatedAt,
    ),
  );
  files.set('robots.txt', 'User-agent: *\nDisallow: /\n');
  return files;
}
