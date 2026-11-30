import type { CandidateProfile } from '../schemas/candidate-profile';
import type { CoverLetter, Language, TailoredResume } from './schemas';

export interface DocBlock {
  heading?: string;
  meta?: string;
  text?: string;
  bullets?: string[];
}
export interface DocSection {
  title: string;
  blocks: DocBlock[];
}
export interface ResumeDoc {
  name: string;
  headline: string;
  contact: string[];
  sections: DocSection[];
  warnings: string[];
}

const LABELS = {
  'pt-BR': {
    summary: 'Resumo', skills: 'Competências', experience: 'Experiência', projects: 'Projetos',
    education: 'Formação', certifications: 'Formações Complementares', languages: 'Idiomas', present: 'Atual',
  },
  en: {
    summary: 'Summary', skills: 'Skills', experience: 'Experience', projects: 'Projects',
    education: 'Education', certifications: 'Additional Training', languages: 'Languages', present: 'Present',
  },
} as const;

const LANG_NAMES: Record<string, Record<Language, string>> = {
  Português: { 'pt-BR': 'Português', en: 'Portuguese' },
  Inglês: { 'pt-BR': 'Inglês', en: 'English' },
};

const LEVEL_EN: Record<string, string> = {
  'Intermediário (leitura e compreensão técnica)': 'Intermediate (technical reading and comprehension)',
  Nativo: 'Native', Básico: 'Basic', Intermediário: 'Intermediate', Avançado: 'Advanced', Fluente: 'Fluent',
};

const fmt =(ym: string) => ym.replace(/^(\d{4})-(\d{2})$/, '$2/$1');

function period(start: string | undefined, end: string | null | undefined, present: string) {
  if (!start && end === undefined) return undefined;
  const s = start ? fmt(start) : undefined;
  const e = end === null ? present : end ? fmt(end) : undefined;
  return [s, e].filter(Boolean).join(' – ') || undefined;
}

/** Monta o documento a partir do perfil (fatos) + seleção/redação do LLM. */
export function buildResumeDoc(profile: CandidateProfile, tailored: TailoredResume): ResumeDoc {
  const lang = tailored.language;
  const L = LABELS[lang];
  const b = profile.basics;
  const warnings: string[] = [];
  if (!b.email) warnings.push('E-mail ausente no profile.json: o currículo sai sem e-mail.');
  if (!b.phone) warnings.push('Telefone ausente no profile.json.');
  if (!b.links.linkedin) warnings.push('LinkedIn ausente no profile.json.');

  const contact = [b.location, b.email, b.phone, b.links.linkedin, b.links.github, b.links.portfolio].filter(
    (x): x is string => !!x,
  );

  const sections: DocSection[] = [];
  if (tailored.summary.length) {
    sections.push({ title: L.summary, blocks: [{ text: tailored.summary.map((c) => c.text).join(' ') }] });
  }
  const skillById = new Map(profile.skills.map((s) => [s.id, s.name]));
  const skills = tailored.skills.map((id) => skillById.get(id)).filter((x): x is string => !!x);
  if (skills.length) sections.push({ title: L.skills, blocks: [{ text: skills.join(' · ') }] });

  const expById = new Map(profile.experience.map((e) => [e.id, e]));
  const expBlocks: DocBlock[] = [];
  for (const sel of tailored.experience) {
    const e = expById.get(sel.id);
    if (!e) continue;
    expBlocks.push({
      heading: `${e.title} — ${e.company}`,
      meta: period(e.start, e.end, L.present),
      bullets: sel.bullets.map((x) => x.text),
    });
  }
  if (expBlocks.length) sections.push({ title: L.experience, blocks: expBlocks });

  const projById = new Map(profile.projects.map((p) => [p.id, p]));
  const projBlocks = tailored.projects.flatMap((sel) => {
    const p = projById.get(sel.id);
    return p ? [{ heading: p.name, meta: p.url, text: sel.text }] : [];
  });
  if (projBlocks.length) sections.push({ title: L.projects, blocks: projBlocks });

  sections.push({
    title: L.education,
    blocks: profile.education.map((e) => ({
      heading: `${e.degree} — ${e.institution}`,
      meta: period(e.start, e.end, L.present),
      bullets: e.notes,
    })),
  });
  if (profile.certifications.length) {
    sections.push({
      title: L.certifications,
      blocks: profile.certifications.map((c) => ({ text: `${c.name}${c.issuer ? ` — ${c.issuer}` : ''}` })),
    });
  }
  if (profile.languages.length) {
    sections.push({
      title: L.languages,
      blocks: [
        {
          text: profile.languages
            .map((l) => {
              const level = l.level && lang === 'en' ? (LEVEL_EN[l.level] ?? l.level) : l.level;
              return `${LANG_NAMES[l.name]?.[lang] ?? l.name}${level ? ` (${level})` : ''}`;
            })
            .join(' · '),
        },
      ],
    });
  }
  return { name: b.fullName, headline: b.headline, contact, sections, warnings };
}

export function toMarkdown(doc: ResumeDoc): string {
  const out = [`# ${doc.name}`, `**${doc.headline}**`, doc.contact.join(' | '), ''];
  for (const s of doc.sections) {
    out.push(`## ${s.title}`);
    for (const b of s.blocks) {
      if (b.heading) out.push(`### ${b.heading}`);
      if (b.meta) out.push(`*${b.meta}*`);
      if (b.text) out.push(b.text);
      for (const x of b.bullets ?? []) out.push(`- ${x}`);
      out.push('');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML de coluna única, fontes padrão e texto selecionável (ATS-friendly). */
export function toHtml(doc: ResumeDoc, lang: Language): string {
  const body = doc.sections
    .map(
      (s) =>
        `<h2>${esc(s.title)}</h2>` +
        s.blocks
          .map(
            (b) =>
              `<div class="b">${b.heading ? `<h3>${esc(b.heading)}</h3>` : ''}${b.meta ? `<div class="m">${esc(b.meta)}</div>` : ''}${b.text ? `<p>${esc(b.text)}</p>` : ''}${b.bullets?.length ? `<ul>${b.bullets.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`,
          )
          .join(''),
    )
    .join('');
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'pt-BR'}"><head><meta charset="utf-8"><title>${esc(doc.name)}</title><style>
body{font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;line-height:1.35;color:#000;margin:0}
h1{font-size:20pt;margin:0}.h{font-size:11pt;margin:2px 0}.c{font-size:9.5pt;margin-bottom:6px}
h2{font-size:12pt;border-bottom:1px solid #000;margin:12px 0 4px;padding-bottom:1px;text-transform:uppercase}
h3{font-size:10.5pt;margin:6px 0 0}.m{font-size:9.5pt;font-style:italic}p{margin:2px 0}ul{margin:2px 0 4px 18px;padding:0}li{margin:1px 0}
</style></head><body><h1>${esc(doc.name)}</h1><div class="h">${esc(doc.headline)}</div><div class="c">${esc(doc.contact.join(' | '))}</div>${body}</body></html>`;
}

export function coverLetterToMarkdown(profile: CandidateProfile, letter: CoverLetter): string {
  return [`# ${profile.basics.fullName}`, '', ...letter.paragraphs.map((p) => p.text + '\n'), ''].join('\n').trim() + '\n';
}
