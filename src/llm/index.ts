import { AnthropicLlmClient } from '../tailoring/llm-client';
import type { LlmClient } from '../tailoring/llm-client';
import { GeminiLlmClient } from './gemini';

export type Provider = 'gemini' | 'anthropic';

/** Provedor principal: Gemini. Troque com LLM_PROVIDER=anthropic no .env. */
export function createLlmClient(provider = process.env.LLM_PROVIDER || 'gemini'): LlmClient {
  switch (provider.toLowerCase()) {
    case 'gemini':
      return new GeminiLlmClient();
    case 'anthropic':
      return new AnthropicLlmClient();
    default:
      throw new Error(`LLM_PROVIDER inválido: "${provider}" (use gemini ou anthropic)`);
  }
}
