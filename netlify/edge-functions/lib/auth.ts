/** HTTP Basic Auth sem dependências (roda no Deno do Netlify Edge e no Node/Vitest). */

/** Comparação em tempo constante (evita vazar o tamanho/prefixo da senha por timing). */
export function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export type AuthResult = 'ok' | 'denied' | 'not_configured';

/**
 * Falha FECHADA: sem SITE_USER/SITE_PASSWORD configurados nada é servido.
 * `header` é o valor de `Authorization`.
 */
export function checkBasicAuth(header: string | null | undefined, user?: string, password?: string): AuthResult {
  if (!user || !password) return 'not_configured';
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(header ?? '');
  if (!m) return 'denied';
  let decoded: string;
  try {
    decoded = atob(m[1]!);
  } catch {
    return 'denied';
  }
  const i = decoded.indexOf(':');
  if (i < 0) return 'denied';
  const okUser = safeEqual(decoded.slice(0, i), user);
  const okPass = safeEqual(decoded.slice(i + 1), password);
  return okUser && okPass ? 'ok' : 'denied';
}
