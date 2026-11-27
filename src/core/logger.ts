import pino, { type Logger } from 'pino';

export type { Logger };

export function createLogger(level = process.env.LOG_LEVEL ?? 'info'): Logger {
  return pino({
    level,
    redact: ['*.email', '*.phone', 'profile.basics', 'headers.authorization'],
  });
}
