// Netlify Edge Function: senha (Basic Auth) em TODAS as rotas. Roda no Deno, antes de servir o snapshot.
// Variáveis (painel do Netlify → Site configuration → Environment variables): SITE_USER, SITE_PASSWORD.
import { checkBasicAuth } from './lib/auth.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

export default async (request: Request, context: { next(): Promise<Response> }) => {
  const result = checkBasicAuth(
    request.headers.get('authorization'),
    Netlify.env.get('SITE_USER'),
    Netlify.env.get('SITE_PASSWORD'),
  );
  if (result === 'ok') return context.next();
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
  if (result === 'not_configured') {
    return new Response('Site bloqueado: defina SITE_USER e SITE_PASSWORD no Netlify.', { status: 503, headers });
  }
  return new Response('Autenticação necessária.', {
    status: 401,
    headers: { ...headers, 'www-authenticate': 'Basic realm="JobPilot", charset="UTF-8"' },
  });
};

export const config = { path: '/*' };
