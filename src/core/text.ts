const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML -> texto simples. Greenhouse devolve HTML escapado, por isso decodifica antes e depois. */
export function htmlToText(html: string): string {
  let s = html;
  if (!/<[a-z][\s\S]*>/i.test(s)) s = decodeEntities(s); // HTML escapado (&lt;p&gt;)
  s = s
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|ul|ol)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** minúsculas, sem acento, sem pontuação, espaços colapsados */
export function normalizeKey(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function detectLanguage(text: string): 'pt-BR' | 'en' | 'unknown' {
  const t = ` ${stripAccents(text.toLowerCase())} `;
  const count = (words: string[]) => words.reduce((n, w) => n + (t.split(` ${w} `).length - 1), 0);
  const pt = count(['de', 'para', 'com', 'em', 'voce', 'uma', 'nos', 'vaga', 'experiencia', 'equipe', 'que', 'ou']);
  const en = count(['the', 'and', 'for', 'with', 'you', 'our', 'will', 'team', 'experience', 'of', 'to', 'we']);
  if (pt + en < 5) return 'unknown';
  return pt > en ? 'pt-BR' : 'en';
}

const LOCATION_FILLER =
  /\b(state of sao paulo|estado de sao paulo|remote|remoto|hybrid|hibrido|onsite|on site|presencial|brazil|brasil|sp)\b/g;
const NOT_THE_CITY = /\b(state|estado|interior|metropolitan|metropolitana|regiao|region|grande|greater)\b/;

/**
 * A cidade da vaga é uma das `cities`? Compara pelo PRIMEIRO trecho do local, sem ruído
 * ("Remote", "Brazil", "SP"). Evita falso positivo de estado/região:
 * "Campinas, São Paulo" NÃO casa com "São Paulo"; "São Paulo, SP" casa.
 */
export function locationMatchesCity(location: string | undefined, cities: string[]): boolean {
  if (!location) return false;
  const segments = location
    .split(/[,;|/()\u2013\u2014-]+/)
    .map((s) => normalizeKey(s).replace(LOCATION_FILLER, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const head = segments[0];
  if (!head || NOT_THE_CITY.test(head)) return false;
  return cities.some((c) => {
    const key = normalizeKey(c);
    return !!key && (head === key || head.startsWith(`${key} `));
  });
}
