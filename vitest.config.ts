import { defineConfig } from 'vitest/config';

// Testes de integração abrem Chromium de verdade; 5s (padrão) estoura quando rodam em paralelo.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000 } });
