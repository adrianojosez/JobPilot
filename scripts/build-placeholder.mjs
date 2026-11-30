// Build do Netlify (deploy via Git): não há dados no repositório, então publica só uma página vazia.
// Se dist-web/index.html já existir (deploy local com snapshot), NÃO sobrescreve.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

if (existsSync('dist-web/index.html')) {
  console.log('dist-web/index.html já existe: mantendo o snapshot.');
} else {
  mkdirSync('dist-web', { recursive: true });
  writeFileSync(
    'dist-web/index.html',
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>JobPilot</title></head><body style="font-family:system-ui;padding:2rem"><h1>JobPilot</h1><p>Snapshot ainda não publicado. Gere localmente com <code>npm run jobpilot -- export-web</code> e publique com <code>netlify deploy --prod --dir dist-web</code>.</p></body></html>`,
  );
  writeFileSync('dist-web/robots.txt', 'User-agent: *\nDisallow: /\n');
  console.log('dist-web/ placeholder criado.');
}
