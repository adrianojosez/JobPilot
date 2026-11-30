import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GEMINI_MODEL, GeminiLlmClient, type GeminiLike } from '../../src/llm/gemini';
import { createLlmClient } from '../../src/llm';
import { extractJson } from '../../src/tailoring/llm-client';

const mockClient = (impl: GeminiLike['models']['generateContent']) => {
  const generateContent = vi.fn(impl);
  return { client: { models: { generateContent } } as GeminiLike, generateContent };
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GeminiLlmClient', () => {
  it('pede JSON nativo, envia system/user e usa o modelo padrão gemini-3.5-flash-lite', async () => {
    vi.stubEnv('GEMINI_MODEL', '');
    const { client, generateContent } = mockClient(async () => ({ text: '{"ok":true}' }));
    const llm = new GeminiLlmClient({ client });
    await expect(llm.complete({ system: 'SYS', user: 'USR' })).resolves.toBe('{"ok":true}');
    const arg = generateContent.mock.calls[0]![0];
    expect(arg.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(arg.contents).toBe('USR');
    expect(arg.config.systemInstruction).toBe('SYS');
    expect(arg.config.responseMimeType).toBe('application/json');
    expect(arg.config.maxOutputTokens).toBeGreaterThanOrEqual(8192);
  });

  it('lê GEMINI_MODEL do ambiente', async () => {
    vi.stubEnv('GEMINI_MODEL', 'gemini-2.5-pro');
    const { client, generateContent } = mockClient(async () => ({ text: '{}' }));
    await new GeminiLlmClient({ client }).complete({ system: 's', user: 'u' });
    expect(generateContent.mock.calls[0]![0].model).toBe('gemini-2.5-pro');
  });

  it('exige GEMINI_API_KEY quando não há client injetado', () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(() => new GeminiLlmClient()).toThrow(/GEMINI_API_KEY/);
  });

  it('faz retry com backoff em 429 e desiste em erros não transitórios', async () => {
    const sleeps: number[] = [];
    let n = 0;
    const { client, generateContent } = mockClient(async () => {
      if (n++ < 2) throw new Error('429 RESOURCE_EXHAUSTED');
      return { text: '{"a":1}' };
    });
    const llm = new GeminiLlmClient({ client, sleep: async (ms) => void sleeps.push(ms) });
    await expect(llm.complete({ system: 's', user: 'u' })).resolves.toBe('{"a":1}');
    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([2000, 4000]);

    const bad = mockClient(async () => {
      throw new Error('400 INVALID_ARGUMENT');
    });
    await expect(new GeminiLlmClient({ client: bad.client }).complete({ system: 's', user: 'u' })).rejects.toThrow(/400/);
    expect(bad.generateContent).toHaveBeenCalledTimes(1);
  });

  it('resposta vazia vira erro explícito', async () => {
    const { client } = mockClient(async () => ({ text: '' }));
    await expect(new GeminiLlmClient({ client }).complete({ system: 's', user: 'u' })).rejects.toThrow(/vazia/);
  });

  it('saída JSON é compatível com o extrator usado pelo tailoring', async () => {
    const { client } = mockClient(async () => ({ text: '```json\n{"x":1}\n```' }));
    const raw = await new GeminiLlmClient({ client }).complete({ system: 's', user: 'u' });
    expect(extractJson(raw)).toEqual({ x: 1 });
  });
});

describe('createLlmClient', () => {
  it('padrão é Gemini; rejeita provedor desconhecido', () => {
    vi.stubEnv('GEMINI_API_KEY', 'k');
    vi.stubEnv('LLM_PROVIDER', '');
    expect(createLlmClient()).toBeInstanceOf(GeminiLlmClient);
    expect(() => createLlmClient('foo')).toThrow(/LLM_PROVIDER/);
  });
});
