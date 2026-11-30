import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from 'pino';
import type { ApplyResult } from '../executor/runner';
import type { Notifier } from '../executor/types';
import type { CandidateProfile } from '../schemas/candidate-profile';
import { exportPrompt } from '../tailoring/manual';
import type { ScreeningAnswer } from '../tailoring/schemas';
import type { JobStatus } from '../schemas/application-record';
import type { Tracker } from '../tracker/db';
import { assertTransition } from '../tracker/state-machine';
import { actionsFragment, alertsFragment, esc, eventsTable, employmentLabel, funnel, jobTable, layout, STATUSES, statusLabel, workModeLabel } from './views';

export class MemoryNotifier implements Notifier {
  items: { level: string; jobId: string; message: string; ts: string }[] = [];
  constructor(private inner?: Notifier) {}
  notify(level: 'info' | 'warn', jobId: string, message: string) {
    this.items.unshift({ level, jobId, message, ts: new Date().toISOString() });
    this.items = this.items.slice(0, 30);
    this.inner?.notify(level, jobId, message);
  }
}

export interface DashboardDeps {
  tracker: Tracker;
  logger: Logger;
  notifier: MemoryNotifier;
  /** dispara o executor para uma vaga já aprovada pelo clique humano */
  apply: (jobId: string) => Promise<ApplyResult>;
  outRoot?: string;
  htmxPath?: string;
  /** habilita a exportação de prompt para uso manual no Gemini */
  profile?: CandidateProfile;
}

const FILES: Record<string, string> = {
  'resume.html': 'text/html; charset=utf-8',
  'resume.pdf': 'application/pdf',
  'resume.md': 'text/plain; charset=utf-8',
  'cover.md': 'text/plain; charset=utf-8',
  'recruiter-message.md': 'text/plain; charset=utf-8',
  'answers.json': 'application/json; charset=utf-8',
  'audit.json': 'application/json; charset=utf-8',
};

const DIRECT: Record<string, JobStatus> = {
  applied: 'APPLIED',
  skip: 'SKIPPED',
  interview: 'INTERVIEW',
  rejected: 'REJECTED',
};

export function buildDashboard(deps: DashboardDeps): FastifyInstance {
  const { tracker, notifier } = deps;
  const outRoot = deps.outRoot ?? 'output';
  const app = Fastify({ logger: false });
  const inFlight = new Set<string>();

  // Proteção local: só localhost (anti DNS-rebinding) e POST apenas via HTMX (anti CSRF cross-site).
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return reply.code(403).send('host não permitido');
    if (req.method === 'POST' && req.headers['hx-request'] !== 'true') return reply.code(403).send('requisição inválida');
  });

  const readFile = (id: string, name: string) => {
    const p = join(outRoot, id, name);
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
  };

  // htmx envia POST como application/x-www-form-urlencoded (corpo vazio). Sem parser o Fastify
  // responde 415 e o clique "não faz nada". Aceita e ignora o corpo.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  // Qualquer falha em rota de vaga vira um aviso visível na própria UI (nunca um clique mudo).
  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    const err = error;
    const id = (req.params as { id?: string } | undefined)?.id;
    deps.logger.error({ url: req.url, err: String(err) }, 'erro na dashboard');
    const msg = `Erro: ${err instanceof Error ? err.message : String(err)}`;
    if (id && tracker.get(id)) {
      return reply.code(err.statusCode && err.statusCode < 500 ? err.statusCode : 500).type('text/html').send(actions(id, msg));
    }
    return reply.code(err.statusCode ?? 500).type('text/plain').send(msg);
  });

  /** Último resultado do executor por vaga, mostrado na UI após o término. */
  const lastResult = new Map<string, string>();
  const describe = (r: ApplyResult): string => {
    switch (r.outcome) {
      case 'FILLED_AWAITING_HUMAN':
        return `Formulário preenchido (${r.filled.join(', ') || 'sem campos'}). Revise na janela do navegador, envie manualmente e depois clique em "Marcar como aplicada".`;
      case 'PAUSED':
        return `Formulário parcialmente preenchido (${r.filled.join(', ') || 'nada'}). Falta ação humana: ${r.reason}. A janela do navegador segue aberta: complete, envie e depois clique em "Marcar como aplicada".`;
      case 'SUBMITTED':
        return 'Candidatura enviada e confirmada.';
      case 'SUBMIT_UNCONFIRMED':
        return 'Envio realizado sem confirmação. Verifique no site antes de reenviar.';
      case 'REFUSED':
        return `Executor recusou: ${r.reason}`;
      default:
        return `Executor falhou: ${r.reason}`;
    }
  };

  const actions = (id: string, message?: string) => {
    const row = tracker.get(id)!;
    const running = inFlight.has(id);
    return actionsFragment(row, { running, message: message ?? (running ? undefined : lastResult.get(id)) });
  };

  app.get('/static/htmx.min.js', async (_req, reply) => {
    const path = deps.htmxPath ?? join('node_modules', 'htmx.org', 'dist', 'htmx.min.js');
    return reply.type('application/javascript').send(readFileSync(path));
  });

  app.get('/', async (req, reply) => {
    const q = (req.query as { status?: string }).status;
    const status = (STATUSES as string[]).includes(q ?? '') ? (q as JobStatus) : 'QUEUED_REVIEW';
    const body = `${funnel(tracker.countByStatus(), status)}
<div class="card"><h3>Alertas do executor</h3><div hx-get="/alerts" hx-trigger="every 5s" hx-swap="innerHTML">${alertsFragment(notifier.items)}</div></div>
<h2>${esc(statusLabel(status))}</h2>${jobTable(tracker.list([status]))}`;
    return reply.type('text/html').send(layout('Funil', body));
  });

  app.get('/alerts', async (_req, reply) => reply.type('text/html').send(alertsFragment(notifier.items)));

  app.get('/jobs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = tracker.get(id);
    if (!row) return reply.code(404).type('text/html').send(layout('404', '<p>Vaga não encontrada.</p>'));
    const p = row.posting;
    const d = row.scoreDetail;
    const cover = readFile(id, 'cover.md');
    const recruiter = readFile(id, 'recruiter-message.md');
    const answersRaw = readFile(id, 'answers.json');
    const answers: ScreeningAnswer[] = answersRaw ? (JSON.parse(answersRaw) as ScreeningAnswer[]) : [];
    const hasResume = existsSync(join(outRoot, id, 'resume.html'));
    const hasPdf = existsSync(join(outRoot, id, 'resume.pdf'));

    const left = `<div class="card"><h3>Vaga original</h3>
<p><b>${esc(p.company)}</b> — ${esc(p.title)}<br><span class="muted">${esc(p.source)} · ${esc(p.location ?? '')} · ${esc(employmentLabel(p.employmentType))} / ${esc(workModeLabel(p.workMode))}</span><br>
<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Abrir vaga original ↗</a></p>
<pre>${esc(p.descriptionText)}</pre></div>
<div class="card"><h3>Pontuação ${row.score ?? '—'}</h3>
${(d?.pros ?? []).map((x) => `<div class="pro">+ ${esc(x)}</div>`).join('')}${(d?.cons ?? []).map((x) => `<div class="con">− ${esc(x)}</div>`).join('')}
${row.eliminatedBy?.length ? `<div class="con">Descartada por: ${esc(row.eliminatedBy.join('; '))}</div>` : ''}</div>`;

    const right = `<div class="card"><h3>Currículo gerado ${hasPdf ? `· <a href="/jobs/${esc(id)}/files/resume.pdf" target="_blank">baixar PDF</a>` : ''}</h3>
${hasResume ? `<iframe sandbox src="/jobs/${esc(id)}/files/resume.html"></iframe>` : '<p class="muted">Ainda não gerado (rode o comando tailor).</p>'}</div>
<div class="card"><h3>Mensagem para o recrutador</h3><pre>${esc(recruiter ?? '—')}</pre></div>
<div class="card"><h3>Cover letter</h3><pre>${esc(cover ?? '—')}</pre></div>
<div class="card"><h3>Respostas de triagem</h3>${
      answers.length
        ? `<table>${answers
            .map(
              (a) =>
                `<tr><td>${esc(a.question)}</td><td>${a.status === 'NEEDS_HUMAN' ? '<span class="human" title="NEEDS_HUMAN">Requer resposta humana — responda manualmente</span>' + (a.note ? ` <span class="muted">(perfil: ${esc(a.note)})</span>` : '') : esc(a.answer)}</td></tr>`,
            )
            .join('')}</table>`
        : '<span class="muted">—</span>'
    }</div>`;

    const body = `<p><a href="/?status=${esc(row.status)}">← voltar</a></p>
<div class="card">${actions(id)}${deps.profile ? `<p><a href="/jobs/${esc(id)}/prompt">📋 Exportar prompt para o Gemini (modo manual)</a></p>` : ''}</div>
<div class="cols"><div>${left}</div><div>${right}</div></div>
<div class="card"><h3>Histórico de eventos</h3>${eventsTable(tracker.events(id))}</div>`;
    return reply.type('text/html').send(layout(`${p.company} — ${p.title}`, body));
  });

  app.get('/jobs/:id/actions', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!tracker.get(id)) return reply.code(404).send('não encontrada');
    return reply.type('text/html').send(actions(id));
  });

  app.get('/jobs/:id/prompt', async (req, reply) => {
    const { id } = req.params as { id: string };
    const row = tracker.get(id);
    if (!row || !deps.profile) return reply.code(404).send('indisponível');
    const prompt = exportPrompt(row.posting, deps.profile);
    const body = `<p><a href="/jobs/${esc(id)}">← voltar</a></p>
<div class="card"><h3>Prompt para o chat do Gemini</h3>
<p class="muted">Cole no Gemini, copie o JSON da resposta para um arquivo e rode:<br>
<code>npm run jobpilot -- import-tailored ${esc(id)} resposta.json</code></p>
<p><button class="ok" onclick="navigator.clipboard.writeText(document.getElementById('p').value).then(()=>this.textContent='Copiado!')">Copiar prompt</button></p>
<textarea id="p" readonly style="width:100%;height:520px;font-family:monospace;font-size:12px">${esc(prompt)}</textarea></div>`;
    return reply.type('text/html').send(layout('Prompt manual', body));
  });

  app.get('/jobs/:id/files/:name', async (req, reply) => {
    const { id, name } = req.params as { id: string; name: string };
    const type = FILES[name];
    const path = join(outRoot, id, name);
    if (!type || !tracker.get(id) || !existsSync(path)) return reply.code(404).send('arquivo não encontrado');
    reply.header('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    return reply.type(type).send(readFileSync(path));
  });

  const conflict = (reply: FastifyReply, id: string, msg: string) =>
    reply.code(409).type('text/html').send(actions(id, msg));

  app.post('/jobs/:id/:action', async (req, reply) => {
    const { id, action } = req.params as { id: string; action: string };
    const row = tracker.get(id);
    if (!row) return reply.code(404).send('vaga não encontrada');
    if (inFlight.has(id)) return conflict(reply, id, 'Executor em andamento para esta vaga.');

    if (action === 'approve') {
      if (row.status !== 'QUEUED_REVIEW') return conflict(reply, id, `Só vagas em QUEUED_REVIEW podem ser aprovadas (atual: ${row.status}).`);
      inFlight.add(id);
      lastResult.delete(id);
      tracker.note(id, 'aprovada pelo usuário no dashboard');
      void deps
        .apply(id)
        .then((r) => {
          lastResult.set(id, describe(r));
          deps.logger.info({ jobId: id, outcome: r.outcome, reason: r.reason }, 'executor concluído');
        })
        .catch((err) => {
          const reason = String(err instanceof Error ? err.message : err);
          lastResult.set(id, `Executor falhou: ${reason}`);
          deps.notifier.notify('warn', id, `Executor falhou: ${reason}`);
          try { tracker.note(id, `executor lançou erro: ${reason}`); } catch { /* vaga removida */ }
          deps.logger.error({ jobId: id, err: reason }, 'executor lançou erro');
        })
        .finally(() => inFlight.delete(id));
      return reply.type('text/html').send(actions(id, 'Executor iniciado. Acompanhe a janela do navegador e os alertas.'));
    }

    const to = DIRECT[action];
    if (!to) return reply.code(404).send('ação desconhecida');
    try {
      assertTransition(row.status, to);
      tracker.transition(id, to, { reason: `ação manual no dashboard (${action})` });
    } catch (err) {
      return conflict(reply, id, String(err instanceof Error ? err.message : err));
    }
    return reply.type('text/html').send(actions(id));
  });

  return app;
}
