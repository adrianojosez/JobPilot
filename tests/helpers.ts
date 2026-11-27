import { readFileSync } from 'node:fs';
import { pino } from 'pino';
import { AppConfig } from '../src/core/config';
import { CandidateProfile } from '../src/schemas/candidate-profile';
import { normalizeJob } from '../src/connectors/normalize';
import type { JobPosting, RawJob } from '../src/schemas/job-posting';

export const NOW = new Date('2026-11-27T12:00:00Z');
export const silentLogger = pino({ level: 'silent' });

export const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'));

export function testProfile(over: Partial<CandidateProfile['preferences']> = {}): CandidateProfile {
  const base = CandidateProfile.parse(JSON.parse(readFileSync('data/profile.example.json', 'utf8')));
  return { ...base, preferences: { ...base.preferences, ...over } };
}

export const testConfig = (over: Partial<AppConfig> = {}): AppConfig => ({
  ...AppConfig.parse({}),
  ...over,
});

export function makeJob(over: Partial<RawJob> = {}): JobPosting {
  return normalizeJob(
    {
      source: 'greenhouse',
      url: 'https://example.com/jobs/1',
      title: 'Senior Full Stack Engineer',
      company: 'Acme',
      location: 'Remote, Brazil',
      workMode: 'remote',
      employmentType: 'PJ',
      descriptionText:
        'Build features with TypeScript, React, Node.js and PostgreSQL. REST APIs and Git required.',
      postedAt: '2026-11-25T00:00:00.000Z',
      ...over,
    },
    NOW,
  );
}
