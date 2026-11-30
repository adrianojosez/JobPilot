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
  } else if (cmd === 'tailor') {
    const { AnthropicLlmClient } = await import('./tailoring/llm-client');
    const { tailorScored } = await import('./pipeline/tailor-step');
    const tracker = Tracker.open(config.dbPath);
    try {
      const limit = Number(process.argv[3]) || 5;
      console.table(
        await tailorScored({ tracker, profile: loadProfile(), llm: new AnthropicLlmClient(), logger, limit }),
      );
    } finally {
      tracker.close();
    }
  } else if (cmd === 'list') {
    const tracker = Tracker.open(config.dbPath);
    for (const r of tracker.list(['SCORED', 'QUEUED_REVIEW'])) {
      console.log(`${String(r.score).padStart(3)}  ${r.posting.company} — ${r.posting.title}\n     ${r.posting.url}`);
    }
    console.table(tracker.countByStatus());
    tracker.close();
  } else {
    console.log('uso: npm run jobpilot -- <run|tailor [n]|list>   (modo atual: ' + config.mode + ')');
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
