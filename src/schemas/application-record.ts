import { z } from 'zod';

export const JobStatus = z.enum([
  'NEW',
  'SCORED',
  'TAILORED',
  'QUEUED_REVIEW',
  'APPLIED',
  'INTERVIEW',
  'REJECTED',
  'SKIPPED',
  'FAILED',
]);
export type JobStatus = z.infer<typeof JobStatus>;

export const Mode = z.enum(['SUGGEST_ONLY', 'AUTO_APPLY']);
export type Mode = z.infer<typeof Mode>;

export const ScoreBreakdown = z.object({
  score: z.number().int().min(0).max(100),
  components: z.record(z.string(), z.number()),
  pros: z.array(z.string()),
  cons: z.array(z.string()),
});
export type ScoreBreakdown = z.infer<typeof ScoreBreakdown>;

export const ApplicationRecord = z.object({
  id: z.string(),
  jobId: z.string(),
  status: JobStatus,
  mode: Mode,
  score: ScoreBreakdown.optional(),
  eliminatedBy: z.array(z.string()).optional(),
  artifacts: z
    .object({
      resumeMd: z.string(),
      resumePdf: z.string(),
      coverLetter: z.string(),
      answers: z.string(),
      auditReport: z.string(),
    })
    .partial()
    .optional(),
  guardReport: z.object({ passed: z.boolean(), violations: z.array(z.string()) }).optional(),
  approvedBy: z.enum(['user', 'allowlist']).optional(),
  approvedAt: z.string().optional(),
  appliedAt: z.string().optional(),
  failureReason: z.string().optional(),
  pausedFor: z.enum(['CAPTCHA', '2FA', 'LOGIN', 'MANUAL']).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ApplicationRecord = z.infer<typeof ApplicationRecord>;
