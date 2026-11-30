/** Dicionário de tecnologias: nome canônico -> padrões (fonte de regex, case-insensitive). */
const TECH: Record<string, string[]> = {
  TypeScript: ['typescript', 'ts'],
  JavaScript: ['javascript', 'js', 'ecmascript', 'es6'],
  React: ['react(?:\\.js|js)?(?!\\s*native)'],
  'React Native': ['react[\\s-]*native'],
  'Next.js': ['next\\.?js', 'nextjs'],
  'Node.js': ['node\\.?js', 'nodejs', 'node'],
  Angular: ['angular(?:js)?'],
  'Vue.js': ['vue(?:\\.js|js)?'],
  HTML: ['html5?'],
  CSS: ['css3?', 'sass', 'scss', 'tailwind(?:\\s*css)?'],
  SQL: ['sql'],
  PostgreSQL: ['postgres(?:ql)?'],
  'SQL Server': ['sql\\s*server', 'mssql', 't-sql'],
  MySQL: ['mysql'],
  MongoDB: ['mongo(?:db)?'],
  'REST APIs': ['rest(?:ful)?\\s*apis?', 'restful'],
  GraphQL: ['graphql'],
  Git: ['git(?:hub|lab)?'],
  'Google Tag Manager': ['gtm', 'google\\s*tag\\s*manager'],
  Analytics: ['google\\s*analytics', 'ga4', 'analytics'],
  SEO: ['seo'],
  '.NET': ['\\.net(?:\\s*core)?', 'dotnet', 'asp\\.net'],
  'C#': ['c#', 'csharp'],
  PHP: ['php', 'laravel'],
  Python: ['python', 'django', 'flask', 'fastapi'],
  Java: ['java', 'spring(?:\\s*boot)?'],
  Go: ['golang'],
  Ruby: ['ruby(?:\\s*on\\s*rails)?', 'rails'],
  Rust: ['rust'],
  Docker: ['docker'],
  Kubernetes: ['kubernetes', 'k8s'],
  AWS: ['aws', 'amazon\\s*web\\s*services'],
  Azure: ['azure'],
  GCP: ['gcp', 'google\\s*cloud'],
  Redis: ['redis'],
  'CI/CD': ['ci\\s*/\\s*cd', 'github\\s*actions', 'jenkins'],
  Jest: ['jest', 'vitest', 'cypress', 'playwright'],
  Figma: ['figma'],
};

const compiled = Object.entries(TECH).map(([name, pats]) => ({
  name,
  re: new RegExp(`(?<![A-Za-z0-9])(?:${pats.join('|')})(?![A-Za-z0-9+#])`, 'i'),
}));

export function extractTech(text: string): string[] {
  return compiled.filter(({ re }) => re.test(text)).map(({ name }) => name);
}

const aliasIndex = new Map<string, string>();
for (const [name, pats] of Object.entries(TECH)) {
  aliasIndex.set(name.toLowerCase(), name);
  for (const p of pats) if (/^[a-z0-9#.\-\s]+$/i.test(p.replace(/\\/g, ''))) {
    aliasIndex.set(p.replace(/\\/g, '').toLowerCase(), name);
  }
}

/** Mapeia um nome livre ("nodejs", "Postgres") ao nome canônico; devolve o original se desconhecido. */
export function canonicalTech(name: string): string {
  const key = name.trim().toLowerCase();
  const hit = aliasIndex.get(key);
  if (hit) return hit;
  const found = extractTech(name.trim());
  return found.length === 1 ? found[0]! : name.trim();
}
