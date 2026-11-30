import 'dotenv/config';
import { buildConnectors } from './connectors/registry';
import { loadAppConfig, loadProfile, loadSources } from './core/config';
import { HttpClient } from './core/http';
import { createLogger } from './core/logger';
import { runPipeline } from './pipeline/run';
import { Tracker } from './tracker/db';

async function main() {
  const [cmd = 'help'] = process.argv.slice(2);
  const logger = createLogger();
  const config = loadAppConfig();

  if (cmd === 'run') {
    const tracker = Tracker.open(config.dbPath);
    try {
      const summary = await runPipeline({
        connectors: buildConnectors(loadSources()),
        ctx: { http: new HttpClient(config.http, logger), logger, now: new Date() },
        profile: loadProfile(),
        config,
        tracker,
        logger,
      });
      console.table(summary);
    } finally {
      tracker.close();
    }
  } else if (cmd === 'export-web') {
    const { buildSnapshot } = await import('./web/snapshot');
    const { mkdirSync, rmSync, writeFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const out = process.argv[3] ?? 'dist-web';
    const tracker = Tracker.open(config.dbPath);
    try {
      const files = buildSnapshot(tracker);
      rmSync(join(out, 'jobs'), { recursive: true, force: true });
      for (const [rel, content] of files) {
        const p = join(out, rel);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, content, 'utf8');
      }
      console.log(`Snapshot somente leitura: ${files.size} arquivos em ${out}/ (sem perfil, currículos, respostas ou banco).`);
      console.log(`Publicar: npx netlify deploy --prod --dir ${out}`);
    } finally {
      tracker.close();
    }
  } else if (cmd === 'rescore') {
    const { rescore } = await import('./pipeline/rescore');
    const tracker = Tracker.open(config.dbPath);
    try {
      const apply = !process.argv.includes('--dry');
      const r = rescore({ tracker, profile: loadProfile(), config, apply });
      console.log(`${apply ? 'Aplicado' : 'Simulação (--dry)'}: ${r.evaluated} vagas reavaliadas, ${r.changes.length} mudanças.`);
      for (const c of r.changes) {
        console.log(`${c.kind.padEnd(6)} [${c.id.slice(0, 8)}] ${String(c.from ?? '—').padStart(3)} → ${String(c.to ?? '—').padStart(3)}  ${c.company} — ${c.title} (${c.workMode}; ${c.location ?? 'sem local'})${c.reason ? ` | ${c.reason}` : ''}`);
      }
    } finally {
      tracker.close();
    }
  } else if (cmd === 'tailor') {
    const { createLlmClient } = await import('./llm');
    const { tailorScored } = await import('./pipeline/tailor-step');
    const tracker = Tracker.open(config.dbPath);
    try {
      const limit = Number(process.argv[3]) || 5;
      console.table(
        await tailorScored({ tracker, profile: loadProfile(), llm: createLlmClient(), logger, limit }),
      );
    } finally {
      tracker.close();
    }
  } else if (cmd === 'export-prompt' || cmd === 'import-tailored') {
    const { exportPrompt, importTailored, readImportFile } = await import('./tailoring/manual');
    const tracker = Tracker.open(config.dbPath);
    try {
      const wanted = process.argv[3];
      if (!wanted) throw new Error(`uso: ${cmd} <jobId> ${cmd === 'import-tailored' ? '<arquivo.json>' : ''}`);
      const matches = tracker.list().filter((r) => r.id === wanted || r.id.startsWith(wanted));
      if (matches.length !== 1) throw new Error(`jobId "${wanted}" ${matches.length ? 'ambíguo' : 'não encontrado'} (use \`list\`)`);
      const row = matches[0]!;
      const profile = loadProfile();
      if (cmd === 'export-prompt') {
        process.stdout.write(exportPrompt(row.posting, profile) + '\n');
      } else {
        const file = process.argv[4];
        if (!file) throw new Error('uso: import-tailored <jobId> <arquivo.json>');
        const r = await importTailored({ jobId: row.id, raw: readImportFile(file), tracker, profile });
        if (r.ok) {
          console.log(`OK: documentos em ${r.outDir}; vaga em QUEUED_REVIEW.`);
          for (const w of r.warnings) console.log(`aviso: ${w}`);
        } else {
          console.error('REJEITADO pela trava anti-alucinação (nada foi gravado):');
          for (const v of [...r.guard.resume.violations, ...r.guard.cover.violations]) console.error(` - ${v}`);
          console.error('Cole estas violações no chat e peça para corrigir, depois importe de novo.');
          process.exitCode = 1;
        }
      }
    } finally {
      tracker.close();
    }
  } else if (cmd === 'dashboard') {
    const { buildDashboard, MemoryNotifier } = await import('./dashboard/server');
    const { applyToJob, consoleNotifier } = await import('./executor/runner');
    const { loadApprovals } = await import('./core/config');
    const tracker = Tracker.open(config.dbPath);
    const profile = loadProfile();
    const notifier = new MemoryNotifier(consoleNotifier(logger));
    const approvals = loadApprovals();
    const app = buildDashboard({
      tracker,
      logger,
      notifier,
      profile,
      apply: (jobId) =>
        applyToJob(jobId, { tracker, profile, mode: config.mode, approvals, logger, notifier }),
    });
    const port = Number(process.env.PORT) || 3000;
    await app.listen({ port, host: '127.0.0.1' });
    console.log(`Dashboard: http://localhost:${port}  (modo ${config.mode})`);
  } else if (cmd === 'list') {
    const tracker = Tracker.open(config.dbPath);
    for (const r of tracker.list(['SCORED', 'QUEUED_REVIEW'])) {
      console.log(`${String(r.score).padStart(3)}  [${r.id.slice(0, 8)}] ${r.posting.company} — ${r.posting.title}\n     ${r.posting.url}`);
    }
    console.table(tracker.countByStatus());
    tracker.close();
  } else {
    console.log('uso: npm run jobpilot -- <run|rescore [--dry]|export-web [dir]|tailor [n]|dashboard|list|export-prompt <jobId>|import-tailored <jobId> <arquivo.json>>   (modo atual: ' + config.mode + ')');
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
