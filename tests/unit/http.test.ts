import { describe, expect, it, vi } from 'vitest';
import { HttpClient, HttpError } from '../../src/core/http';
import { silentLogger } from '../helpers';

const opts = { minIntervalMs: 1000, jitterMs: 0, maxRetries: 2, timeoutMs: 1000 };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe('HttpClient', () => {
  it('espera o intervalo mínimo entre requisições ao mesmo host', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const c = new HttpClient(opts, silentLogger, {
      fetch: async () => json({ ok: 1 }),
      sleep: async (ms) => { sleeps.push(ms); t += ms; },
      now: () => t,
      random: () => 0,
    });
    await c.getJson('https://a.test/1');
    await c.getJson('https://a.test/2');
    await c.getJson('https://b.test/1'); // outro host: sem espera
    expect(sleeps).toEqual([1000]);
  });

  it('faz retry em 429 respeitando Retry-After', async () => {
    const sleeps: number[] = [];
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({}, 429, { 'retry-after': '3' }))
      .mockResolvedValueOnce(json({ ok: true }));
    const c = new HttpClient(opts, silentLogger, { fetch: fetchFn, sleep: async (ms) => { sleeps.push(ms); }, now: () => 0, random: () => 0 });
    await expect(c.getJson('https://a.test/x')).resolves.toEqual({ ok: true });
    expect(sleeps).toContain(3000);
  });

  it('não faz retry em 404 e desiste após maxRetries em 500', async () => {
    const f404 = vi.fn().mockResolvedValue(json({}, 404));
    const c1 = new HttpClient(opts, silentLogger, { fetch: f404, sleep: async () => {}, now: () => 0, random: () => 0 });
    await expect(c1.getJson('https://a.test/x')).rejects.toBeInstanceOf(HttpError);
    expect(f404).toHaveBeenCalledTimes(1);

    const f500 = vi.fn().mockResolvedValue(json({}, 500));
    const c2 = new HttpClient(opts, silentLogger, { fetch: f500, sleep: async () => {}, now: () => 0, random: () => 0 });
    await expect(c2.getJson('https://a.test/y')).rejects.toBeInstanceOf(HttpError);
    expect(f500).toHaveBeenCalledTimes(3);
  });
});
