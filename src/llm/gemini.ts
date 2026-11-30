import { GoogleGenAI } from '@google/genai';
import type { LlmClient } from '../tailoring/llm-client';

// Verificado contra a API (SDK usa v1): 'gemini-2.5-flash' => 404 ("no longer available to new users")
// e os aliases '*-latest' / '*-preview' => 404. Modelos GA como este respondem. Troque via GEMINI_MODEL.
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/** Subconjunto do SDK usado aqui (facilita mock nos testes). */
export interface GeminiLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config: {
        systemInstruction: string;
        responseMimeType: string;
        maxOutputTokens: number;
      };
    }): Promise<{ text?: string }>;
  };
}

export interface GeminiOptions {
  apiKey?: string;
  model?: string;
  client?: GeminiLike;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

const RETRYABLE = /\b(429|500|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|overloaded/i;

/**
 * Provedor Gemini. Pede JSON nativo (`responseMimeType: application/json`);
 * a validação continua no zod + tailoring/guard, que é independente do provedor.
 */
export class GeminiLlmClient implements LlmClient {
  private client: GeminiLike;
  private model: string;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;

  constructor(opts: GeminiOptions = {}) {
    const apiKey = opts.apiKey ?? process.env.GEMINI_API_KEY;
    if (!opts.client && !apiKey) throw new Error('GEMINI_API_KEY ausente (defina no .env)');
    this.client = opts.client ?? (new GoogleGenAI({ apiKey }) as unknown as GeminiLike);
    this.model = opts.model ?? (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
  }

  async complete({ system, user, maxTokens = 8192 }: { system: string; user: string; maxTokens?: number }) {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.client.models.generateContent({
          model: this.model,
          contents: user,
          config: {
            systemInstruction: system,
            responseMimeType: 'application/json',
            // modelos 2.5 gastam tokens "pensando"; folga evita JSON truncado
            maxOutputTokens: Math.max(maxTokens, 8192),
          },
        });
        const text = res.text;
        if (!text) throw new Error('resposta vazia do Gemini (possível bloqueio de segurança)');
        return text;
      } catch (err) {
        if (attempt >= this.maxRetries || !RETRYABLE.test(String(err))) throw err;
        await this.sleep(2000 * 2 ** attempt); // respeita limites da camada gratuita
      }
    }
  }
}
